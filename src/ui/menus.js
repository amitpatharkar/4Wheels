import { vehicleStats, torqueAt } from '../vehicles.js'
import { straightRun } from '../physics/perf.js'
import { medalFor, MEDALS } from '../activities/base.js'
import { longitudinalCurve, lateralCurve, KAPPA_PEAK, ALPHA_PEAK } from '../physics/tire.js'

const $ = (s) => document.querySelector(s)
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

export class Menus
{
    constructor(game)
    {
        this.game = game
        this.overlay = $('#overlay')
        this.panel = $('#panel')
        this.current = null
        this.overlay.addEventListener('click', (e) =>
        {
            if(e.target === this.overlay && this.current && this.current !== 'intro') this.closeAll()
        })
        $('#btn-menu').addEventListener('click', () => this.openPause())
        $('#btn-list').addEventListener('click', () => this.toggleActivities())
        this.openIntro()
    }

    isOpen() { return this.current !== null }
    blocksDriving() { return this.current !== null && this.current !== 'list' }

    show(name, html, cls = '')
    {
        this.current = name
        this.panel.className = 'panel ' + cls
        this.panel.innerHTML = html
        this.overlay.classList.add('visible')
        this.panel.scrollTop = 0
        this.game.input.enabled = name === 'list'
        for(const el of this.panel.querySelectorAll('[data-action]'))
            el.addEventListener('click', (e) => { e.stopPropagation(); this.action(el.dataset.action, el.dataset) })
    }

    closeAll()
    {
        if(this.current === 'intro') this.startDriving()
        this.current = null
        this.overlay.classList.remove('visible')
        this.game.input.enabled = true
        this.game.paused = false
    }

    handleEnter()
    {
        if(!this.current) return false
        if(this.current === 'intro') { this.startDriving(); return true }
        if(this.current === 'result') { this.action('retry'); return true }
        this.closeAll()
        return true
    }

    startDriving()
    {
        this.current = null
        this.overlay.classList.remove('visible')
        this.game.input.enabled = true
        this.game.paused = false
        this.game.audio.start(this.game.spec)
        const s = this.game.storage.settings
        if(!s.seenIntro)
        {
            s.seenIntro = true
            this.game.storage.save()
            setTimeout(() => this.game.hud.toast('Drive into a glowing ring and press Enter — or press 1-9 to teleport', 'info'), 800)
            setTimeout(() => this.game.hud.toast('Press T for live tyre telemetry, G for the spec sheet', 'info'), 4000)
        }
    }

    action(name, data)
    {
        const g = this.game
        switch(name)
        {
            case 'start': this.startDriving(); break
            case 'close': this.closeAll(); break
            case 'garage': this.openGarage(); break
            case 'help': this.openHelp(); break
            case 'intro': this.openIntro(); break
            case 'list': this.openActivities(); break
            case 'share': this.openShare(); break
            case 'stats': this.openStats(); break
            case 'pause': this.openPause(); break
            case 'hub': this.closeAll(); g.goHub(); break
            case 'practice':
            {
                const url = new URL(location.href)
                url.searchParams.set('seed', Math.random().toString(36).slice(2, 8))
                location.href = url.toString()
                break
            }
            case 'daily':
            {
                const url = new URL(location.href)
                url.searchParams.delete('seed')
                location.href = url.toString()
                break
            }
            case 'go':
            {
                const a = g.activities.find((x) => x.meta.id === data.id)
                this.closeAll()
                if(a) { g.teleportTo(a); g.startActivity(a) }
                break
            }
            case 'teleport':
            {
                const a = g.activities.find((x) => x.meta.id === data.id)
                this.closeAll()
                if(a) g.teleportTo(a)
                break
            }
            case 'retry':
            {
                const a = this.lastActivity
                this.closeAll()
                if(a) g.startActivity(a)
                break
            }
            case 'next':
            {
                const done = g.storage.day(g.daily.key).results
                const next = g.activities.find((x) => !done[x.meta.id]) || g.activities[(g.activities.indexOf(this.lastActivity) + 1) % g.activities.length]
                this.closeAll()
                g.teleportTo(next)
                break
            }
            case 'copy':
            {
                const text = $('#share-text').textContent
                const done = () => { $('#copy-btn').textContent = 'Copied ✓' }
                if(navigator.clipboard) navigator.clipboard.writeText(text).then(done, () => this.selectShare())
                else this.selectShare()
                break
            }
            case 'toggle':
            {
                const s = g.storage.settings
                const key = data.key
                if(key === 'drive')
                {
                    s.drive = s.drive === 'sim' ? 'arcade' : 'sim'
                    g.storage.save()
                    location.reload()
                    return
                }
                if(key === 'steerAssist') s.steerAssist = s.steerAssist > 0 ? 0 : 0.6
                else if(key === 'units') s.units = s.units === 'mph' ? 'kmh' : 'mph'
                else s[key] = !s[key]
                g.car.assists.abs = s.abs
                g.car.assists.tcs = s.tcs
                g.car.assists.esc = s.esc
                g.car.assists.autoGear = s.autoGear
                g.car.assists.steerAssist = s.steerAssist
                g.audio.setEnabled(s.sound)
                g.storage.save()
                this.openPause()
                break
            }
        }
    }

    selectShare()
    {
        const r = document.createRange()
        r.selectNodeContents($('#share-text'))
        const sel = window.getSelection()
        sel.removeAllRanges()
        sel.addRange(r)
    }

    // ---------------------------------------------------------------
    carSummary()
    {
        const g = this.game
        const s = g.spec
        const st = vehicleStats(s)
        const run = straightRun(g.perf, 400)
        let t100 = null
        const v = run.vProfile
        // rough 0-100 from the profile (1 m steps)
        let t = 0
        for(let i = 0; i < v.length - 1; i++)
        {
            const vm = Math.max(0.5, (v[i] + v[i + 1]) / 2)
            t += 1 / vm
            if(v[i + 1] >= 100 / 3.6) { t100 = t; break }
        }
        return {
            kw: Math.round(st.power / 1000),
            hp: Math.round(st.power / 745.7),
            nm: Math.round(st.torque),
            pw: Math.round(st.power / 745.7 / (s.mass / 1000)),
            t100
        }
    }

    vehicleCard()
    {
        const g = this.game
        const s = g.spec
        const c = this.carSummary()
        const col = '#' + s.color.toString(16).padStart(6, '0')
        return `
        <div class="car-card" style="--car:${col}">
            <div class="car-swatch"></div>
            <div class="car-info">
                <div class="car-cat">${esc(s.category)} · ${s.layout}</div>
                <div class="car-name">${esc(s.name)}</div>
                <div class="car-stats">
                    <span><b>${c.hp}</b> hp</span>
                    <span><b>${c.nm}</b> N·m</span>
                    <span><b>${s.mass}</b> kg</span>
                    <span><b>${Math.round(s.frontWeight * 100)}:${Math.round((1 - s.frontWeight) * 100)}</b> F:R</span>
                    <span><b>${c.t100 ? c.t100.toFixed(1) : '--'}</b> s 0-100</span>
                </div>
                <p class="car-desc">${esc(s.description)}</p>
            </div>
        </div>`
    }

    conditions()
    {
        const d = this.game.daily
        return `<div class="conditions">
            <span>${d.weather.icon} ${d.weather.name}</span>
            <span>🛞 ${esc(d.tire.name)}</span>
            <span>🕒 ${d.timeOfDay}</span>
            <span>μ × ${d.gripMul.toFixed(2)}</span>
        </div>`
    }

    paramText(a)
    {
        const c = a.cfg
        switch(a.meta.id)
        {
            case 'drag': return `${c.distance} m`
            case 'brake': return `${c.targetKmh} km/h`
            case 'slalom': return `${c.cones} cones · ${c.spacing} m`
            case 'skidpad': return `R ${c.radius} m`
            case 'drift': return `${Math.round(a.path.length)} m`
            case 'jump': return `${c.angle}° · ${c.runup} m run`
            case 'hill': return `${Math.round(c.gradient * 100)}% ${c.surface}`
            case 'circuit': return `${Math.round(a.path.length)} m`
            case 'parking': return c.type.replace('-', ' ')
        }
        return ''
    }

    activityRows(clickAction = 'teleport')
    {
        const g = this.game
        const res = g.storage.day(g.daily.key).results
        return g.activities.map((a, i) =>
        {
            const r = res[a.meta.id]
            const m = r ? medalFor(r.best) : null
            return `<button class="act-row" data-action="${clickAction}" data-id="${a.meta.id}" style="--accent:${a.meta.color}">
                <span class="act-key">${i + 1}</span>
                <span class="act-icon">${a.meta.icon}</span>
                <span class="act-name"><b>${a.meta.name}</b><small>${esc(this.paramText(a))}</small></span>
                <span class="act-score">${r ? `<b>${r.best}</b><small>${r.primary ? esc(r.primary.value) : ''}</small>` : '<small>not played</small>'}</span>
                <span class="act-medal">${m ? m.emoji : ''}</span>
            </button>`
        }).join('')
    }

    openIntro()
    {
        const g = this.game
        const d = g.daily
        const stats = g.storage.stats()
        const date = new Date(d.date + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
        const total = g.storage.total(d.key)
        this.show('intro', `
            <div class="intro-head">
                <div class="logo">4<span>WHEELS</span></div>
                <div class="daily-tag">${d.practice ? 'PRACTICE · ' + esc(d.key.replace('practice-', 'seed ')) : `DAILY #${d.number} · ${date}`}</div>
            </div>
            <p class="lead">A new car, new weather and new tracks every day. Nine driving challenges, all scored against a <b>real vehicle-dynamics model</b>.</p>
            ${this.vehicleCard()}
            ${this.conditions()}
            <h3>Today's challenges ${total ? `<span class="pill">${total} / 9000</span>` : ''}</h3>
            <div class="act-list">${this.activityRows('go')}</div>
            <div class="buttons">
                <button class="primary" data-action="start">▶ Start driving <kbd>Enter</kbd></button>
                <button data-action="garage">🔧 Spec sheet</button>
                <button data-action="help">⌨️ How to play</button>
                ${d.practice ? '<button data-action="daily">📅 Back to daily</button>' : '<button data-action="practice">🎲 Random practice</button>'}
            </div>
            <div class="stats-line">Played ${stats.played} · Streak ${stats.streak} · Best ${stats.bestTotal}</div>
        `, 'wide')
        this.game.paused = true
    }

    openActivities()
    {
        this.show('list', `
            <div class="panel-head"><h2>Challenges</h2><button class="x" data-action="close">✕</button></div>
            <p class="muted">Click to teleport to the start pad (or press 1-9 while driving). Best score of the day counts.</p>
            <div class="act-list">${this.activityRows('teleport')}</div>
            <div class="buttons"><button class="primary" data-action="share">📋 Share results</button><button data-action="hub">🏠 Hub (0)</button></div>
        `)
    }

    toggleActivities()
    {
        if(this.current === 'list') this.closeAll()
        else this.openActivities()
    }

    openResult(a, result, record)
    {
        this.lastActivity = a
        const m = result.medal
        const entry = record ? record.entry : null
        const improved = record && record.improved && !record.isFirst
        const g = this.game
        const allDone = Object.keys(g.storage.day(g.daily.key).results).length === 9
        g.hud.updateDaily()
        this.show('result', `
            <div class="result-head" style="--accent:${a.meta.color}">
                <div class="result-icon">${a.meta.icon}</div>
                <div>
                    <div class="muted">${a.meta.name}</div>
                    <div class="result-primary">${esc(result.primary.label)}: <b>${esc(result.primary.value)}</b></div>
                </div>
                <div class="result-score"><span>${result.score}</span><small>/ 1000</small><div class="medal">${m ? m.emoji : ''}</div></div>
            </div>
            ${improved ? '<div class="banner good">New best today!</div>' : ''}
            ${entry ? `<div class="muted small">Best today: <b>${entry.best}</b> · attempts: ${entry.attempts}</div>` : ''}
            <table class="details">${result.details.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table>
            <div class="insight">🔬 ${result.insight || a.meta.engineering}</div>
            <div class="buttons">
                <button class="primary" data-action="retry">↻ Retry <kbd>Enter</kbd></button>
                <button data-action="next">→ Next challenge</button>
                <button data-action="close">Drive freely</button>
                ${allDone ? '<button class="accent" data-action="share">📋 Share today</button>' : ''}
            </div>
        `)
    }

    shareText()
    {
        const g = this.game
        const d = g.daily
        const res = g.storage.day(d.key).results
        const total = g.storage.total(d.key)
        const row = g.activities.map((a) =>
        {
            const r = res[a.meta.id]
            const m = r ? medalFor(r.best) : null
            return m ? m.square : '⬛'
        }).join('')
        const medals = g.activities.map((a) => { const r = res[a.meta.id]; return r ? medalFor(r.best).emoji : '·' }).join('')
        const head = d.practice ? `4Wheels practice (${d.key.replace('practice-', '')})` : `4Wheels #${d.number}`
        const url = location.origin + location.pathname
        return `${head} ${d.weather.icon} ${g.spec.name}\n${row}\n${medals}\n${total}/9000\n${url}`
    }

    openShare()
    {
        this.show('share', `
            <div class="panel-head"><h2>Share today</h2><button class="x" data-action="close">✕</button></div>
            <pre id="share-text" class="share">${esc(this.shareText())}</pre>
            <p class="muted small">🟩 gold · 🟨 silver · 🟧 bronze · ⬜ finished · ⬛ not done. Everyone gets the same car and tracks today.</p>
            <div class="buttons"><button class="primary" id="copy-btn" data-action="copy">Copy to clipboard</button><button data-action="close">Close</button></div>
        `)
    }

    openStats()
    {
        const s = this.game.storage.stats()
        this.show('stats', `
            <div class="panel-head"><h2>Statistics</h2><button class="x" data-action="close">✕</button></div>
            <div class="stat-grid">
                <div><b>${s.played}</b><small>days played</small></div>
                <div><b>${s.streak}</b><small>current streak</small></div>
                <div><b>${s.bestStreak}</b><small>best streak</small></div>
                <div><b>${s.bestTotal}</b><small>best day</small></div>
                <div><b>${s.average}</b><small>average day</small></div>
            </div>
            <div class="buttons"><button data-action="pause">Back</button></div>
        `)
    }

    openPause()
    {
        const s = this.game.storage.settings
        const tog = (key, label, on, hint) => `<button class="toggle ${on ? 'on' : ''}" data-action="toggle" data-key="${key}"><span>${label}</span><small>${hint}</small><i>${on ? 'ON' : 'OFF'}</i></button>`
        this.show('pause', `
            <div class="panel-head"><h2>Paused</h2><button class="x" data-action="close">✕</button></div>
            <div class="buttons">
                <button class="primary" data-action="close">▶ Resume</button>
                <button data-action="list">🏁 Challenges</button>
                <button data-action="garage">🔧 Spec sheet</button>
                <button data-action="share">📋 Share</button>
                <button data-action="stats">📊 Stats</button>
                <button data-action="help">⌨️ Controls</button>
                <button data-action="hub">🏠 Back to hub</button>
                <button data-action="intro">📅 Daily card</button>
            </div>
            <h3>Driving</h3>
            <div class="toggles">
                ${tog('drive', 'Driving model: ' + (s.drive === 'sim' ? 'Simulation' : 'Arcade'), s.drive !== 'sim', s.drive === 'sim' ? 'Real vehicle dynamics: tyre slip, weight transfer, gearbox. Click for Arcade.' : 'Grippy toy-car handling, hop with Space. Click for Simulation (reloads).')}
            </div>
            <h3>Driver assists ${s.drive === 'sim' ? '' : '<small class="muted">(Simulation model)</small>'}</h3>
            <div class="toggles">
                ${tog('abs', 'ABS', s.abs, 'Anti-lock brakes release a wheel past ~14 % slip')}
                ${tog('tcs', 'Traction control', s.tcs, 'Cuts torque when driven wheels spin')}
                ${tog('esc', 'Stability control (ESC)', s.esc !== false, 'Brakes one front wheel to stop a spin')}
                ${tog('autoGear', 'Automatic gearbox', s.autoGear, 'Off = shift with Q / E (or M)')}
                ${tog('steerAssist', 'Self-aligning steering', s.steerAssist > 0, 'Front wheels follow the slide when you let go')}
                ${tog('sound', 'Sound', s.sound, 'Synthesised engine, tyres and wind (N)')}
                ${tog('units', 'Units: ' + (s.units === 'mph' ? 'mph' : 'km/h'), true, 'Toggle speed units')}
            </div>
            <p class="muted small">Assists don't change your score's par: turning them off is the purist's choice.</p>
        `)
        this.game.paused = true
    }

    openHelp()
    {
        this.show('help', `
            <div class="panel-head"><h2>How to play</h2><button class="x" data-action="close">✕</button></div>
            <div class="help-grid">
                <div><kbd>W</kbd><kbd>↑</kbd> Throttle</div>
                <div><kbd>S</kbd><kbd>↓</kbd> Brake / reverse</div>
                <div><kbd>A</kbd><kbd>D</kbd><kbd>←</kbd><kbd>→</kbd> Steer</div>
                <div><kbd>Space</kbd> Hop / flip back over (Arcade) · handbrake (Sim)</div>
                <div><kbd>Shift</kbd> / <kbd>B</kbd> Handbrake: throw it into a drift</div>
                <div><kbd>Enter</kbd> Start challenge</div>
                <div><kbd>R</kbd> Restart challenge / reset car</div>
                <div><kbd>1</kbd>-<kbd>9</kbd> Teleport to a challenge, <kbd>0</kbd> hub</div>
                <div><kbd>L</kbd> Challenge list</div>
                <div><kbd>C</kbd> Camera · <kbd>V</kbd> look back · wheel zoom</div>
                <div><kbd>T</kbd> Tyre telemetry</div>
                <div><kbd>G</kbd> Spec sheet</div>
                <div><kbd>M</kbd> Manual gearbox · <kbd>Q</kbd>/<kbd>E</kbd> shift</div>
                <div><kbd>N</kbd> Sound · <kbd>Esc</kbd> Pause</div>
                <div>🎮 Gamepad: triggers, stick, A start, X reset, Y camera</div>
            </div>
            <h3>The daily puzzle</h3>
            <p>Every day at midnight a new <b>car</b>, <b>tyre compound</b>, <b>weather</b>, <b>time of day</b>, <b>circuit layout</b>, <b>drift road</b> and new parameters for all nine challenges are generated from the date. Everyone plays the same day. Each challenge scores 0-1000 against a par computed by a lap-time simulator for <i>today's</i> car on <i>today's</i> surface. Retry as much as you like; your best counts. 🥇 850+ · 🥈 650+ · 🥉 400+.</p>
            <h3>The physics</h3>
            <p>The car is a rigid body (Rapier) with four ray-cast suspension corners: spring + damper sized from ride frequency, bump stops and anti-roll bars. Each tyre uses a Pacejka "magic formula" with combined slip, load sensitivity and surface friction. The engine has a real torque curve, turbo lag, rev limiter, clutch, gearbox, final drive and open / limited-slip / locked differentials. Aero drag and downforce, rolling resistance, ABS, traction control and Ackermann steering are all modelled. Nothing is faked: weight transfer, understeer, oversteer and wheelspin all emerge from the forces.</p>
            <p class="muted small">3D cars, trees, bushes, rocks, flowers and cones: <b>Kenney</b> Car Kit &amp; Nature Kit (CC0, kenney.nl). Physics: Rapier. Rendering: three.js.</p>
            <div class="buttons"><button class="primary" data-action="close">Got it</button></div>
        `, 'wide')
    }

    openGarage()
    {
        const g = this.game
        const s = g.spec
        const car = g.car
        const st = vehicleStats(s)
        const c = this.carSummary()
        const e = s.engine
        const sp = car.springs
        const gb = s.gearbox
        const r = s.tire.radius
        const gearRows = gb.ratios.map((ratio, i) =>
        {
            const overall = ratio * gb.final
            const vmax = e.limiter / overall / 60 * 2 * Math.PI * r * 3.6
            const tract = (e.type === 'ev' ? e.peakTorque : st.torque) * overall * gb.efficiency / r
            return `<tr><td>${e.type === 'ev' ? 'Single' : i + 1}</td><td>${ratio.toFixed(2)}</td><td>${overall.toFixed(2)}</td><td>${Math.round(vmax)} km/h</td><td>${(tract / 1000).toFixed(1)} kN</td></tr>`
        }).join('')
        const muEff = s.tire.mu * g.daily.gripMul
        const CdA = s.aero.Cd * s.aero.area
        const drag100 = 0.5 * 1.225 * CdA * Math.pow(100 / 3.6, 2)
        const drag200 = 0.5 * 1.225 * CdA * Math.pow(200 / 3.6, 2)
        const down200 = 0.5 * 1.225 * (s.aero.ClF + s.aero.ClR) * s.aero.area * Math.pow(200 / 3.6, 2)
        const turning = 2 * s.wheelbase / Math.tan(s.steer.lock) + s.trackF
        const brake100 = Math.pow(100 / 3.6, 2) / (2 * muEff * 0.93 * 9.81)
        const ltTransfer = 1 * s.cgHeight / ((s.trackF + s.trackR) / 2)
        this.show('garage', `
            <div class="panel-head"><h2>🔧 ${esc(s.name)} spec sheet</h2><button class="x" data-action="close">✕</button></div>
            ${this.vehicleCard()}
            <div class="spec-grid">
                <section>
                    <h4>Engine · ${esc(e.label)}</h4>
                    <canvas id="engine-chart" width="440" height="200"></canvas>
                    <ul>
                        <li>Peak power <b>${c.kw} kW (${c.hp} hp)</b> @ ${st.powerRpm} rpm</li>
                        <li>Peak torque <b>${c.nm} N·m</b>${st.torqueRpm ? ' @ ' + st.torqueRpm + ' rpm' : ''}</li>
                        ${e.type === 'ev' ? `<li>Regen on lift-off: ${Math.round(e.regen * e.peakTorque)} N·m</li>` : `<li>Idle ${e.idle} · redline ${e.redline} · limiter ${e.limiter} rpm</li><li>Rotating inertia ${e.inertia} kg·m²${e.turbo ? ` · turbo lag τ = ${e.turbo.lag} s` : ''}</li>`}
                        <li>Power-to-weight <b>${c.pw} hp/t</b></li>
                    </ul>
                </section>
                <section>
                    <h4>Driveline · ${s.layout}</h4>
                    <table class="details small"><tr><th>Gear</th><th>Ratio</th><th>Overall</th><th>v at limiter</th><th>Tractive F</th></tr>${gearRows}</table>
                    <ul>
                        <li>Final drive ${gb.final} · efficiency ${Math.round(gb.efficiency * 100)} % · shift ${Math.round(gb.shiftTime * 1000)} ms</li>
                        <li>Differentials: front <b>${s.diff.front}</b>, rear <b>${s.diff.rear}</b>${s.layout === 'AWD' ? `, centre split <b>${Math.round(s.diff.centerSplit * 100)}:${Math.round((1 - s.diff.centerSplit) * 100)}</b>` : ''}</li>
                    </ul>
                </section>
                <section>
                    <h4>Chassis & suspension</h4>
                    <ul>
                        <li>Mass <b>${s.mass} kg</b> · ${Math.round(s.frontWeight * 100)} % front · CoG height ${s.cgHeight} m</li>
                        <li>Wheelbase ${s.wheelbase} m · track ${s.trackF} / ${s.trackR} m</li>
                        <li>Spring rate F/R <b>${(sp.kF / 1000).toFixed(1)} / ${(sp.kR / 1000).toFixed(1)} N/mm</b></li>
                        <li>Ride frequency F/R ${s.suspension.freqF} / ${s.suspension.freqR} Hz · damping ζ = ${s.suspension.zeta}</li>
                        <li>Damper F/R ${Math.round(sp.cF)} / ${Math.round(sp.cR)} N·s/m · travel ${s.suspension.rest} m</li>
                        <li>Anti-roll bars F/R ${s.suspension.arbF / 1000} / ${s.suspension.arbR / 1000} kN/m</li>
                        <li>Lateral load transfer: <b>${Math.round(ltTransfer * 100)} %</b> of weight per g</li>
                        <li>Turning circle ≈ <b>${turning.toFixed(1)} m</b> (Ackermann, lock ${Math.round(s.steer.lock * 180 / Math.PI)}°)</li>
                    </ul>
                </section>
                <section>
                    <h4>Tyres · ${esc(g.daily.tire.name)}</h4>
                    <canvas id="tire-chart" width="440" height="170"></canvas>
                    <ul>
                        <li>Effective μ today <b>${muEff.toFixed(2)}</b> (${g.daily.weather.name})</li>
                        <li>Peak slip ratio ${Math.round(KAPPA_PEAK * 100)} % · peak slip angle ${(Math.atan(ALPHA_PEAK) * 180 / Math.PI).toFixed(1)}°</li>
                        <li>Radius ${r} m · width ${Math.round(s.tire.width * 1000)} mm · inertia ${s.tire.inertia} kg·m²</li>
                    </ul>
                </section>
                <section>
                    <h4>Aero & brakes</h4>
                    <ul>
                        <li>C<sub>d</sub> ${s.aero.Cd} · frontal area ${s.aero.area} m² · C<sub>d</sub>A ${CdA.toFixed(2)} m²</li>
                        <li>Drag at 100 / 200 km/h: <b>${Math.round(drag100)} / ${Math.round(drag200)} N</b></li>
                        <li>Downforce at 200 km/h: <b>${Math.round(down200)} N</b></li>
                        <li>Brake torque ${s.brakes.torque} N·m · bias <b>${Math.round(s.brakes.bias * 100)} % front</b></li>
                        <li>Ideal 100-0 km/h today ≈ <b>${brake100.toFixed(1)} m</b></li>
                    </ul>
                </section>
            </div>
            <div class="buttons"><button class="primary" data-action="close">Close</button></div>
        `, 'wide')
        this.drawEngineChart()
        this.drawTireChart()
    }

    drawEngineChart()
    {
        const cv = $('#engine-chart')
        if(!cv) return
        const ctx = cv.getContext('2d')
        const e = this.game.spec.engine
        const W = cv.width, H = cv.height, pad = 34
        const maxRpm = e.limiter
        let maxT = 0, maxP = 0
        const pts = []
        for(let rpm = Math.max(500, e.idle); rpm <= maxRpm; rpm += maxRpm / 120)
        {
            const t = torqueAt(e, rpm)
            const p = t * rpm * 2 * Math.PI / 60 / 1000
            pts.push([rpm, t, p])
            maxT = Math.max(maxT, t); maxP = Math.max(maxP, p)
        }
        ctx.clearRect(0, 0, W, H)
        ctx.strokeStyle = 'rgba(255,255,255,0.12)'
        ctx.fillStyle = 'rgba(255,255,255,0.55)'
        ctx.font = '11px Inter, system-ui, sans-serif'
        for(let i = 0; i <= 4; i++)
        {
            const y = pad / 2 + (H - pad) * i / 4
            ctx.beginPath(); ctx.moveTo(pad, y); ctx.lineTo(W - pad, y); ctx.stroke()
        }
        const X = (rpm) => pad + (W - 2 * pad) * rpm / maxRpm
        const Yt = (t) => pad / 2 + (H - pad) * (1 - t / (maxT * 1.1))
        const Yp = (p) => pad / 2 + (H - pad) * (1 - p / (maxP * 1.1))
        const line = (fn, color) =>
        {
            ctx.strokeStyle = color
            ctx.lineWidth = 2.5
            ctx.beginPath()
            pts.forEach(([rpm, t, p], i) => { const x = X(rpm), y = fn(t, p); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y) })
            ctx.stroke()
        }
        line((t) => Yt(t), '#4fc3f7')
        line((t, p) => Yp(p), '#ffb43a')
        if(e.type !== 'ev')
        {
            ctx.fillStyle = 'rgba(255,90,78,0.18)'
            ctx.fillRect(X(e.redline), pad / 2, X(maxRpm) - X(e.redline), H - pad)
        }
        ctx.fillStyle = '#4fc3f7'; ctx.fillText(`Torque (max ${Math.round(maxT)} N·m)`, pad, 12)
        ctx.fillStyle = '#ffb43a'; ctx.fillText(`Power (max ${Math.round(maxP)} kW)`, W / 2, 12)
        ctx.fillStyle = 'rgba(255,255,255,0.55)'
        for(let rpm = 0; rpm <= maxRpm; rpm += maxRpm > 10000 ? 4000 : 1000) ctx.fillText(rpm >= 1000 ? rpm / 1000 + 'k' : rpm, X(rpm) - 6, H - 6)
    }

    drawTireChart()
    {
        const cv = $('#tire-chart')
        if(!cv) return
        const ctx = cv.getContext('2d')
        const W = cv.width, H = cv.height, pad = 26
        ctx.clearRect(0, 0, W, H)
        ctx.strokeStyle = 'rgba(255,255,255,0.12)'
        ctx.beginPath(); ctx.moveTo(pad, H - pad); ctx.lineTo(W - 10, H - pad); ctx.moveTo(pad, 10); ctx.lineTo(pad, H - pad); ctx.stroke()
        const plot = (fn, color, maxX, label, ly) =>
        {
            ctx.strokeStyle = color
            ctx.lineWidth = 2.5
            ctx.beginPath()
            for(let i = 0; i <= 100; i++)
            {
                const x = i / 100 * maxX
                const y = fn(x)
                const px = pad + (W - pad - 10) * i / 100, py = H - pad - (H - pad - 14) * y
                i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)
            }
            ctx.stroke()
            ctx.fillStyle = color
            ctx.font = '11px Inter, system-ui, sans-serif'
            ctx.fillText(label, W - 200, ly)
        }
        plot((x) => longitudinalCurve(x / KAPPA_PEAK), '#ffb43a', 0.6, 'Fx / μFz vs slip ratio (0-60 %)', 20)
        plot((x) => lateralCurve(x / ALPHA_PEAK), '#7bd389', 0.6, 'Fy / μFz vs tan α (0-31°)', 36)
        ctx.fillStyle = 'rgba(255,255,255,0.55)'
        ctx.fillText('peak', pad + (W - pad - 10) * (KAPPA_PEAK / 0.6) - 10, H - 8)
    }
}
