import { SURFACE_COLORS } from '../world/world.js'
import { fmtTime } from '../activities/base.js'

const $ = (sel) => document.querySelector(sel)

export class Hud
{
    constructor(game)
    {
        this.game = game
        this.el = {
            root: $('#hud'),
            speed: $('#hud-speed-value'),
            unit: $('#hud-speed-unit'),
            gear: $('#hud-gear'),
            rpmFill: $('#hud-rpm-fill'),
            rpmText: $('#hud-rpm-text'),
            shift: $('#hud-shift'),
            boost: $('#hud-boost-fill'),
            boostWrap: $('#hud-boost'),
            thr: $('#hud-pedal-thr'),
            brk: $('#hud-pedal-brk'),
            abs: $('#ind-abs'), tcs: $('#ind-tcs'), esc: $('#ind-esc'), lim: $('#ind-lim'), man: $('#ind-man'), hb: $('#ind-hb'),
            activity: $('#hud-activity'),
            actTitle: $('#hud-activity-title'),
            actTimer: $('#hud-activity-timer'),
            actLines: $('#hud-activity-lines'),
            countdown: $('#hud-countdown'),
            big: $('#hud-big'),
            prompt: $('#hud-prompt'),
            toasts: $('#toasts'),
            minimap: $('#minimap'),
            telemetry: $('#telemetry'),
            telCanvas: $('#telemetry-canvas'),
            daily: $('#hud-daily'),
            score: $('#hud-score'),
            surface: $('#hud-surface')
        }
        this.telemetryOn = false
        this.buildMinimap()
        this.updateDaily()
        this.flashT = 0
    }

    updateDaily()
    {
        const g = this.game
        const d = g.daily
        const label = d.practice ? 'Practice' : `#${d.number}`
        this.el.daily.innerHTML = `<b>4WHEELS</b> <span>${label}</span> · ${g.spec.name} · ${d.weather.icon} ${d.weather.name}`
        const total = g.storage.total(d.key)
        const done = Object.keys(g.storage.day(d.key).results).length
        this.el.score.innerHTML = `<b>${total}</b><small> / 9000 · ${done}/9</small>`
    }

    toggleTelemetry()
    {
        this.telemetryOn = !this.telemetryOn
        this.el.telemetry.classList.toggle('visible', this.telemetryOn)
    }

    toast(text, kind = 'info')
    {
        const t = document.createElement('div')
        t.className = 'toast ' + kind
        t.textContent = text
        this.el.toasts.appendChild(t)
        setTimeout(() => t.classList.add('out'), 2200)
        setTimeout(() => t.remove(), 2700)
        while(this.el.toasts.children.length > 4) this.el.toasts.firstChild.remove()
    }

    flash(text)
    {
        this.el.big.textContent = text
        this.el.big.classList.remove('pop')
        void this.el.big.offsetWidth
        this.el.big.classList.add('pop')
    }

    showActivity(a)
    {
        this.el.activity.classList.add('visible')
        this.el.activity.style.setProperty('--accent', a.meta.color)
        this.el.actTitle.innerHTML = `${a.meta.icon} ${a.meta.name}`
    }

    hideActivity()
    {
        this.el.activity.classList.remove('visible')
        this.el.countdown.classList.remove('visible')
    }

    buildMinimap()
    {
        const size = 900, scale = size / 1700 // 1700 m across
        const c = document.createElement('canvas')
        c.width = c.height = size
        const ctx = c.getContext('2d')
        this.mapScale = scale
        this.mapSize = size
        const tx = (x) => size / 2 + x * scale
        const tz = (z) => size / 2 + z * scale
        ctx.fillStyle = '#6f9a4c'
        ctx.fillRect(0, 0, size, size)
        const hex = (n) => '#' + n.toString(16).padStart(6, '0')
        const mm = this.game.world.minimap
        for(const r of mm.rects)
        {
            ctx.save()
            ctx.translate(tx(r.x), tz(r.z))
            ctx.rotate(- r.rotY)
            ctx.fillStyle = hex(SURFACE_COLORS[r.surface] || 0x888888)
            ctx.fillRect(- r.w * scale / 2, - r.l * scale / 2, r.w * scale, r.l * scale)
            ctx.restore()
        }
        for(const r of mm.rings)
        {
            ctx.beginPath()
            ctx.arc(tx(r.x), tz(r.z), (r.r1 + r.r2) / 2 * scale, 0, Math.PI * 2)
            ctx.strokeStyle = hex(SURFACE_COLORS[r.surface])
            ctx.lineWidth = Math.max(1.5, (r.r2 - r.r1) * scale)
            ctx.stroke()
        }
        for(const p of mm.paths)
        {
            ctx.beginPath()
            p.points.forEach((q, i) => i ? ctx.lineTo(tx(q.x), tz(q.z)) : ctx.moveTo(tx(q.x), tz(q.z)))
            if(p.closed) ctx.closePath()
            ctx.strokeStyle = hex(SURFACE_COLORS[p.surface])
            ctx.lineWidth = Math.max(2, p.width * scale)
            ctx.lineJoin = 'round'
            ctx.stroke()
        }
        this.mapCanvas = c
        this.mapCtx = this.el.minimap.getContext('2d')
    }

    drawMinimap()
    {
        const ctx = this.mapCtx
        const cw = this.el.minimap.width, ch = this.el.minimap.height
        const car = this.game.car
        const s = this.mapScale
        const zoom = 1.6
        const cx = this.mapSize / 2 + car.position.x * s
        const cz = this.mapSize / 2 + car.position.z * s
        ctx.save()
        ctx.clearRect(0, 0, cw, ch)
        ctx.beginPath()
        ctx.arc(cw / 2, ch / 2, cw / 2, 0, Math.PI * 2)
        ctx.clip()
        // Rotate so the car's heading points up
        const heading = Math.atan2(car.forward.x, - car.forward.z)
        ctx.translate(cw / 2, ch / 2)
        ctx.rotate(- heading)
        ctx.scale(zoom, zoom)
        ctx.drawImage(this.mapCanvas, - cx, - cz)
        // markers
        for(const m of this.game.world.minimap.markers)
        {
            const mx = (m.x * s + this.mapSize / 2) - cx, mz = (m.z * s + this.mapSize / 2) - cz
            ctx.save()
            ctx.translate(mx, mz)
            ctx.rotate(heading)
            ctx.fillStyle = m.color
            ctx.beginPath()
            ctx.arc(0, 0, 7 / zoom * 1.3, 0, Math.PI * 2)
            ctx.fill()
            ctx.font = `${11 / zoom * 1.3}px sans-serif`
            ctx.textAlign = 'center'
            ctx.textBaseline = 'middle'
            ctx.fillText(m.icon, 0, 0.5)
            ctx.restore()
        }
        ctx.restore()
        // car arrow
        ctx.fillStyle = '#fff'
        ctx.strokeStyle = '#1b1d24'
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.moveTo(cw / 2, ch / 2 - 8)
        ctx.lineTo(cw / 2 + 6, ch / 2 + 7)
        ctx.lineTo(cw / 2, ch / 2 + 3)
        ctx.lineTo(cw / 2 - 6, ch / 2 + 7)
        ctx.closePath()
        ctx.stroke()
        ctx.fill()
    }

    update(dt)
    {
        const g = this.game
        const car = g.car
        const d = car.drivetrain
        const e = g.spec.engine
        const mph = g.storage.settings.units === 'mph'
        const v = Math.abs(car.forwardSpeed) * (mph ? 2.237 : 3.6)
        this.el.speed.textContent = Math.round(v)
        this.el.unit.textContent = mph ? 'mph' : 'km/h'
        this.el.gear.textContent = d.gear < 0 ? 'R' : d.gear === 0 ? 'N' : (e.type === 'ev' ? 'D' : d.gear)
        const rpmRatio = Math.min(1, d.rpm / e.limiter)
        this.el.rpmFill.style.transform = `scaleX(${rpmRatio})`
        this.el.rpmFill.classList.toggle('red', d.rpm > e.redline * 0.96)
        this.el.rpmText.textContent = e.type === 'ev' ? `${(d.rpm / 1000).toFixed(1)}k motor rpm` : `${Math.round(d.rpm / 10) * 10} rpm`
        this.el.shift.classList.toggle('on', e.type !== 'ev' && d.rpm > e.redline * 0.92 && !car.assists.autoGear)
        if(e.turbo) { this.el.boostWrap.style.display = ''; this.el.boost.style.transform = `scaleX(${d.boost})` }
        else this.el.boostWrap.style.display = 'none'
        this.el.thr.style.transform = `scaleY(${car.lastThrottle || 0})`
        this.el.brk.style.transform = `scaleY(${car.lastBrake || 0})`
        this.el.abs.classList.toggle('on', d.absActive)
        this.el.abs.classList.toggle('off', !car.assists.abs)
        this.el.tcs.classList.toggle('on', d.tcsActive)
        this.el.tcs.classList.toggle('off', !car.assists.tcs)
        this.el.esc.classList.toggle('on', !!d.escActive)
        this.el.esc.classList.toggle('off', !car.assists.esc)
        this.el.lim.classList.toggle('on', d.limiter)
        this.el.man.classList.toggle('on', !car.assists.autoGear)
        this.el.hb.classList.toggle('on', g.input.keys.has('Space') || g.input.touch.hand)
        const sw = car.wheels.find((w) => w.inContact)
        this.el.surface.textContent = sw && sw.surface ? sw.surface.name : car.airborne ? 'Airborne' : ''

        // Activity panel
        const a = g.activity
        if(a && (a.state === 'countdown' || a.state === 'running'))
        {
            const st = a.status()
            this.el.actTimer.textContent = st.timer !== null && st.timer !== undefined ? fmtTime(st.timer) : '--'
            this.el.actLines.innerHTML = st.lines.map(([k, val]) => `<div><span>${k}</span><b>${val}</b></div>`).join('')
            if(a.state === 'countdown' && !st.hideCountdown)
            {
                this.el.countdown.classList.add('visible')
                this.el.countdown.textContent = Math.ceil(a.countdown)
            }
            else this.el.countdown.classList.remove('visible')
        }

        // Prompt
        let prompt = ''
        if(g.state === 'free' && g.nearActivity && !g.menus.isOpen())
        {
            const n = g.nearActivity
            prompt = `<kbd>Enter</kbd> Start <b style="color:${n.meta.color}">${n.meta.icon} ${n.meta.name}</b><small>${n.meta.tagline}</small>`
        }
        else if(car.upsideDownTime > 1.5) prompt = '<kbd>R</kbd> Flip the car back over'
        else if(a && a.state === 'running' && a.meta.id === 'drag' && a.rt === null) prompt = 'GREEN! Release <kbd>Space</kbd> · floor <kbd>↑</kbd>'
        else if(a && a.state === 'countdown' && a.meta.id === 'drag') prompt = a.stageT > 1.6 ? 'Hold <kbd>Space</kbd> + <kbd>↑</kbd> · release Space on GREEN' : 'Pre-staging… get ready to hold <kbd>Space</kbd> + <kbd>↑</kbd>'
        if(prompt !== this.lastPrompt)
        {
            this.el.prompt.innerHTML = prompt
            this.el.prompt.classList.toggle('visible', !!prompt)
            this.lastPrompt = prompt
        }

        this.frameCount = (this.frameCount || 0) + 1
        if(this.frameCount % 2 === 0) this.drawMinimap()
        if(this.telemetryOn) this.drawTelemetry()
    }

    drawTelemetry()
    {
        const c = this.el.telCanvas
        const ctx = c.getContext('2d')
        const W = c.width, H = c.height
        const car = this.game.car
        const spec = this.game.spec
        ctx.clearRect(0, 0, W, H)
        ctx.font = '600 11px Inter, system-ui, sans-serif'
        ctx.textBaseline = 'middle'
        const usageColor = (u) => u < 0.85 ? '#5fe08a' : u < 1.1 ? '#ffd23f' : '#ff5a4e'

        // Four wheels laid out like the car (top = front)
        const cellW = W / 2, cellH = 118
        car.wheels.forEach((w, i) =>
        {
            const col = i % 2, row = i < 2 ? 0 : 1
            const x0 = col * cellW, y0 = row * cellH
            const cx = x0 + 44, cy = y0 + 58
            const R = 34
            // friction circle (radius = μ·Fz)
            ctx.strokeStyle = 'rgba(255,255,255,0.25)'
            ctx.lineWidth = 1
            ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke()
            ctx.beginPath(); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.stroke()
            const muFz = Math.max(1, spec.tire.mu * this.game.daily.gripMul * (w.surface ? w.surface.mu : 1) * w.Fz)
            const fx = w.Fx / muFz, fy = w.Fy / muFz
            ctx.fillStyle = usageColor(w.usage)
            ctx.beginPath(); ctx.arc(cx + Math.max(-1.3, Math.min(1.3, fy)) * R, cy - Math.max(-1.3, Math.min(1.3, fx)) * R, 5, 0, Math.PI * 2); ctx.fill()
            // load bar
            const load = Math.min(1, w.Fz / (w.FzNominal * 2.2))
            ctx.fillStyle = 'rgba(255,255,255,0.12)'
            ctx.fillRect(x0 + 86, y0 + 18, 8, 80)
            ctx.fillStyle = '#4fc3f7'
            ctx.fillRect(x0 + 86, y0 + 18 + 80 * (1 - load), 8, 80 * load)
            ctx.fillStyle = '#fff'
            ctx.fillText(['FL', 'FR', 'RL', 'RR'][i], x0 + 6, y0 + 12)
            ctx.fillStyle = 'rgba(255,255,255,0.8)'
            ctx.fillText(`Fz ${(w.Fz / 1000).toFixed(1)}kN`, x0 + 100, y0 + 24)
            ctx.fillText(`κ ${(w.kappa * 100).toFixed(0)}%`, x0 + 100, y0 + 42)
            ctx.fillText(`α ${(w.alpha * 180 / Math.PI).toFixed(1)}°`, x0 + 100, y0 + 60)
            ctx.fillText(`δ ${(w.steer * 180 / Math.PI).toFixed(1)}°`, x0 + 100, y0 + 78)
            ctx.fillStyle = w.absActive ? '#ffb43a' : 'rgba(255,255,255,0.45)'
            ctx.fillText(w.surface ? w.surface.name : 'air', x0 + 100, y0 + 96)
        })

        // g-g diagram
        const gy = cellH * 2 + 10
        const gcx = 70, gcy = gy + 62, gR = 52
        ctx.strokeStyle = 'rgba(255,255,255,0.25)'
        for(const r of [0.5, 1]) { ctx.beginPath(); ctx.arc(gcx, gcy, gR * r, 0, Math.PI * 2); ctx.stroke() }
        ctx.beginPath(); ctx.moveTo(gcx - gR, gcy); ctx.lineTo(gcx + gR, gcy); ctx.moveTo(gcx, gcy - gR); ctx.lineTo(gcx, gcy + gR); ctx.stroke()
        ctx.fillStyle = '#ffb43a'
        ctx.beginPath(); ctx.arc(gcx + Math.max(-1.4, Math.min(1.4, car.gLat)) * gR, gcy - Math.max(-1.4, Math.min(1.4, car.gLong)) * gR, 6, 0, Math.PI * 2); ctx.fill()
        ctx.fillStyle = 'rgba(255,255,255,0.6)'
        ctx.fillText('g-g diagram', gcx - 30, gy + 4)

        const d = car.drivetrain
        const lines = [
            ['Long. g', car.gLong.toFixed(2)],
            ['Lat. g', car.gLat.toFixed(2)],
            ['Body slip β', (car.bodySlip * 180 / Math.PI).toFixed(1) + '°'],
            ['Yaw rate', (car.yawRate * 180 / Math.PI).toFixed(0) + '°/s'],
            ['Engine T', Math.round(d.engineTorque) + ' N·m'],
            ['Wheel T', Math.round(d.wheelTorque) + ' N·m'],
            ['Downforce', Math.round(car.downforce || 0) + ' N'],
            ['Clutch', d.clutchLocked ? 'locked' : 'slipping']
        ]
        lines.forEach(([k, v], i) =>
        {
            ctx.fillStyle = 'rgba(255,255,255,0.6)'
            ctx.fillText(k, 140, gy + 8 + i * 15)
            ctx.fillStyle = '#fff'
            ctx.fillText(v, 225, gy + 8 + i * 15)
        })
    }
}
