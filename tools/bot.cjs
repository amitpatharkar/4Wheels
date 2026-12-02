// Automated end-to-end test: a pure-pursuit robot driver plays every activity.
// Usage: node tools/bot.cjs <outDir> [url] [activityIds,comma,separated]
const { chromium } = require('playwright')
const out = process.argv[2] || '.'
const url = process.argv[3] || 'http://localhost:4173/'
const only = process.argv[4] ? process.argv[4].split(',') : null

;(async () => {
    const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
    const page = await browser.newPage({ viewport: { width: 640, height: 400 } })
    const errors = []
    page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message + '\n' + (e.stack || '').slice(0, 500)))
    page.on('console', (m) => { if(m.type() === 'error') errors.push('console: ' + m.text().slice(0, 300)) })
    await page.goto(url, { waitUntil: 'load' })
    await page.waitForFunction(() => window.__game, null, { timeout: 60000 })
    await page.keyboard.press('Enter')
    await page.waitForTimeout(500)

    await page.evaluate(() =>
    {
        const g = window.__game
        // Software rendering in CI/sandboxes is slow: drop the heavy visual layers for the robot test
        if(g.grass) g.grass.mesh.visible = false
        g.renderer.shadowMap.enabled = false
        g.results = []
        const orig = g.completeActivity.bind(g)
        g.completeActivity = (a, r) => { g.results.push({ id: a.meta.id, score: r.score, primary: r.primary, details: r.details, failed: !!r.failed }); orig(a, r) }

        // ---- Generic pure-pursuit driver ----
        window.makeBot = (points, opts = {}) =>
        {
            const pts = []
            for(const q of points) if(!pts.length || Math.hypot(q.x - pts[pts.length - 1].x, q.z - pts[pts.length - 1].z) > 0.3) pts.push(q)
            const mu = g.perf.mu
            let idx = 0
            return (game, dt) =>
            {
                const car = game.car
                const p = car.position
                // nearest index (local search)
                let best = Infinity, bi = idx
                for(let k = Math.max(0, idx - 5); k < Math.min(pts.length, idx + 60); k++)
                {
                    const d = Math.hypot(pts[k].x - p.x, pts[k].z - p.z)
                    if(d < best) { best = d; bi = k }
                }
                idx = bi
                const v = Math.max(0, car.forwardSpeed)
                const look = (opts.look || 5) + v * (opts.lookGain || 0.45)
                let j = idx, acc = 0
                while(j < pts.length - 1 && acc < look) { acc += Math.hypot(pts[j + 1].x - pts[j].x, pts[j + 1].z - pts[j].z); j++ }
                const t = pts[Math.min(pts.length - 1, j)]
                const dx = t.x - p.x, dz = t.z - p.z
                const lat = dx * car.right.x + dz * car.right.z
                const lon = dx * car.forward.x + dz * car.forward.z
                const L2 = Math.max(1, lat * lat + lon * lon)
                const kappa = 2 * lat / L2
                const delta = Math.atan(kappa * game.spec.wheelbase)
                const win = car.steerWindow || { left: game.spec.steer.lock, right: game.spec.steer.lock }
                let steer = Math.max(-1, Math.min(1, delta / (delta > 0 ? win.right : win.left)))
                // speed target from the tightest curvature in the next ~ (v²/2a) metres
                let vT = opts.vmax || 200
                const horizon = 10 + v * v / (2 * 0.8 * mu * 9.81)
                acc = 0
                for(let k = idx + 1; k < pts.length - 2 && acc < horizon; k++)
                {
                    const a = pts[k - 1], b = pts[k], c = pts[k + 1]
                    const ab = Math.hypot(b.x - a.x, b.z - a.z), bc = Math.hypot(c.x - b.x, c.z - b.z), ac = Math.hypot(c.x - a.x, c.z - a.z)
                    const cr = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x))
                    acc += bc
                    if(cr < 1e-6) continue
                    const R = ab * bc * ac / (2 * cr)
                    const vc = Math.sqrt((opts.grip || 0.8) * mu * 9.81 * R)
                    const vAllowed = Math.sqrt(vc * vc + 2 * 0.75 * mu * 9.81 * Math.max(0, acc - 2))
                    vT = Math.min(vT, vAllowed)
                }
                if(opts.speedFn) vT = Math.min(vT, opts.speedFn(game))
                const err = vT - v
                const throttle = err > 0 ? Math.min(1, err * 0.5 + 0.2) : 0
                const brake = err < -1 ? Math.min(1, -err * 0.25) : 0
                return { throttle, brake, steer, handbrake: 0, shiftUp: false, shiftDown: false }
            }
        }
        window.__noAssist = !!(new URLSearchParams(location.search).get('noassist'))
        window.linePts = (x0, z0, x1, z1, step = 2) =>
        {
            const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / step)
            return Array.from({ length: n + 1 }, (_, i) => ({ x: x0 + (x1 - x0) * i / n, z: z0 + (z1 - z0) * i / n }))
        }
    })

    const runActivity = async (id, setupFn, timeoutMs = 480000) =>
    {
        await page.evaluate(([id, setup]) =>
        {
            const g = window.__game
            const a = g.activities.find((x) => x.meta.id === id)
            g.menus.closeAll()
            g.autopilot = null
            g.teleportTo(a)
            g.startActivity(a)
            const ap = new Function('a', 'g', setup)(a, g)
            window.__trace = []
            let tt = 0
            g.autopilot = (game, dt) => { const c = ap(game, dt); tt += dt; if(Math.floor(tt * 4) !== Math.floor((tt - dt) * 4)) { const car = game.car; const off = a.path ? a.path.nearest(car.position.x, car.position.z).dist.toFixed(1) : '-'; window.__trace.push(`t=${tt.toFixed(2)} ${a.state} v=${(car.speed*3.6).toFixed(0)} off=${off} st=${c.steer.toFixed(2)} δ=${(car.steerAngle*57.3).toFixed(1)} win=${car.steerWindow ? (car.steerWindow.right*57.3).toFixed(1) : '-'} β=${(car.bodySlip*57.3).toFixed(0)} latG=${car.gLat.toFixed(2)} th=${c.throttle.toFixed(2)} br=${c.brake.toFixed(2)} αF=${(car.wheels[0].alpha*57.3).toFixed(0)},${(car.wheels[1].alpha*57.3).toFixed(0)} αR=${(car.wheels[2].alpha*57.3).toFixed(0)},${(car.wheels[3].alpha*57.3).toFixed(0)} tcs=${car.drivetrain.tcsCut.toFixed(2)}`) } return c }
        }, [id, setupFn])
        const t0 = Date.now()
        await page.waitForFunction((n) => window.__game.results.length >= n, (await page.evaluate(() => window.__game.results.length)) + 1, { timeout: timeoutMs, polling: 500 }).catch(() => {})
        await page.waitForTimeout(800)
        await page.screenshot({ path: `${out}/bot-${id}.png` })
        const r = await page.evaluate(() => { const g = window.__game; const r = g.results[g.results.length - 1]; g.autopilot = null; g.menus.closeAll(); return r })
        if(process.env.TRACE) console.log(await page.evaluate(() => (window.__trace || []).join('\n')))
        const t = ((Date.now() - t0) / 1000).toFixed(0)
        console.log(id.padEnd(8), `(${t}s wall)`, r ? JSON.stringify(r) : 'NO RESULT')
    }

    const tests = {
        drag: `const pts = linePts(a.x0 - 5, a.z + 4.5, a.finishX + 60, a.z + 4.5); const bot = makeBot(pts, { look: 10 });
               let greenT = null; return (game, dt) => { const c = bot(game, dt); c.throttle = 1; if(a.state === 'running' && greenT === null) greenT = 0; if(greenT !== null) greenT += dt;
               c.handbrake = (a.state === 'countdown' || (greenT !== null && greenT < 0.18)) ? 1 : 0; return c }`,
        brake: `const pts = linePts(a.x0 - 5, a.z, a.targetX + 60, a.z); const bot = makeBot(pts, { look: 10 });
                return (game, dt) => { const c = bot(game, dt); const f = a.frontPoint(); const v = game.car.speed;
                  const dist = a.targetX - f.x; const need = v * v / (2 * 0.8 * game.perf.mu * 9.81);
                  if(a.vCross === null) { c.throttle = 1; c.brake = 0 } else if(dist < need + 0.5) { c.throttle = 0; c.brake = 1 } else { c.throttle = 0; c.brake = 0 }
                  return c }`,
        slalom: `const pts = [{ x: a.xC, z: a.z0 - 3 }, { x: a.xC, z: a.z0 + 15 }]; for(const gt of a.gates) pts.push({ x: gt.x + gt.side * 1.9, z: gt.z }); pts.push({ x: a.xC, z: a.zEnd + 20 });
                 const dense = []; for(let i = 0; i < pts.length - 1; i++) dense.push(...linePts(pts[i].x, pts[i].z, pts[i+1].x, pts[i+1].z, 1)); return makeBot(dense, { look: 3, lookGain: 0.25, grip: 0.55 })`,
        skidpad: `const pts = []; const start = Math.PI / 2; for(let k = 0; k < 2400; k++) { const ang = start + k * 0.01; pts.push({ x: a.c.x + Math.cos(ang) * a.R, z: a.c.z + Math.sin(ang) * a.R }) }
                  return makeBot(pts, { look: 4, lookGain: 0.3, grip: 0.82 })`,
        drift: `return makeBot(a.path.points, { look: 4, lookGain: 0.35, grip: 0.7 })`,
        jump: `const pts = linePts(a.x, a.z0 - 5, a.x, a.zLip + 200); return makeBot(pts, { look: 12 })`,
        hill: `const pts = linePts(a.x, a.zS + 5, a.x, a.zTop - 40); return makeBot(pts, { look: 10 })`,
        circuit: `if(window.__noAssist) g.car.assists.steerAssist = 0; const p = a.path; const pts = []; for(let s = -14; s < p.length + 60; s += 2) { const q = p.pointAt(s); pts.push({ x: q.x, z: q.z }) } return makeBot(pts, { look: 5, lookGain: 0.4, grip: 0.65 })`,
        parking: `const t = a.target; g.placeCar(t.x, t.z, t.yaw); return () => ({ throttle: 0, brake: 0.2, steer: 0, handbrake: 0 })`
    }
    for(const [id, src] of Object.entries(tests))
    {
        if(only && !only.includes(id)) continue
        await runActivity(id, src)
    }
    const info = await page.evaluate(() => window.__game.activities.map((a) => `${a.meta.id}: ideal=${(a.ideal || a.par || a.idealDist || 0).toFixed(2)}`).join(' | '))
    console.log(info)
    console.log('ERRORS:\n' + errors.slice(0, 20).join('\n'))
    await browser.close()
})()
