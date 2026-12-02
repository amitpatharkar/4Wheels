// Shared activity plumbing: lifecycle, countdown, scoring helpers.

export const MEDALS = [
    { id: 'gold', min: 850, emoji: '🥇', square: '🟩' },
    { id: 'silver', min: 650, emoji: '🥈', square: '🟨' },
    { id: 'bronze', min: 400, emoji: '🥉', square: '🟧' },
    { id: 'none', min: 1, emoji: '▫️', square: '⬜' }
]

export function medalFor(score)
{
    if(score === null || score === undefined) return null
    for(const m of MEDALS) if(score >= m.min) return m
    return { id: 'fail', min: 0, emoji: '❌', square: '⬛' }
}

// Piecewise-linear time score: 1000 at the ideal (physics model) time,
// 850 (gold) at ideal×gold, 650 at ×silver, 400 at ×bronze, 0 at ×zero.
export function timeScore(t, ideal, f = {})
{
    const k = { gold: 1.07, silver: 1.15, bronze: 1.28, zero: 1.9, ...f }
    const x = t / ideal
    const pts = [[1, 1000], [k.gold, 850], [k.silver, 650], [k.bronze, 400], [k.zero, 0]]
    if(x <= 1) return 1000
    for(let i = 1; i < pts.length; i++)
    {
        if(x <= pts[i][0])
        {
            const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]
            return Math.round(y0 + (y1 - y0) * (x - x0) / (x1 - x0))
        }
    }
    return 0
}

export const yawFromDir = (dx, dz) => Math.atan2(- dx, - dz)
export const fmtTime = (t) => t === null || t === undefined || !isFinite(t) ? '--' : t.toFixed(t < 100 ? 2 : 1) + ' s'
export const kmh = (v) => Math.round(v * 3.6)

export class Activity
{
    constructor(game, cfg)
    {
        this.game = game
        this.world = game.world
        this.cfg = cfg
        this.state = 'idle'
        this.elapsed = 0
        this.countdown = 0
        this.messages = []
    }

    get car() { return this.game.car }
    get spec() { return this.game.spec }

    // Front bumper position (world, flat)
    frontPoint()
    {
        const c = this.car
        const half = this.spec.dims.length / 2
        return { x: c.position.x + c.forward.x * half, z: c.position.z + c.forward.z * half }
    }

    begin()
    {
        const p = this.startPose()
        this.game.placeCar(p.x, p.z, p.yaw)
        this.state = 'countdown'
        this.countdown = this.countdownTime ?? 3
        this.lastBeep = Math.ceil(this.countdown)
        this.elapsed = 0
        this.messages = []
        this.onBegin && this.onBegin()
    }

    step(dt, input)
    {
        if(this.state === 'countdown')
        {
            this.countdown -= dt
            this.car.hold = this.holdDuringCountdown !== false
            const c = Math.ceil(this.countdown)
            if(c < this.lastBeep && c > 0) { this.game.audio.beep(520, 0.14); this.lastBeep = c }
            this.onCountdown && this.onCountdown(dt, input)
            if(this.countdown <= 0 && this.state === 'countdown') this.go()
            return
        }
        if(this.state === 'running')
        {
            this.elapsed += dt
            this.onStep(dt, input)
        }
    }

    go()
    {
        this.state = 'running'
        this.car.hold = false
        this.game.audio.beep(1040, 0.35)
        this.game.hud.flash('GO!')
        this.onGo && this.onGo()
    }

    message(text, kind = 'info')
    {
        this.game.hud.toast(text, kind)
    }

    finish(result)
    {
        if(this.state !== 'running') return
        this.state = 'done'
        this.car.hold = false
        this.onEnd && this.onEnd()
        result.score = Math.max(0, Math.min(1000, Math.round(result.score)))
        this.game.completeActivity(this, result)
    }

    fail(reason)
    {
        if(this.state === 'done' || this.state === 'idle') return
        this.state = 'done'
        this.car.hold = false
        this.onEnd && this.onEnd()
        this.game.completeActivity(this, { score: 0, failed: true, primary: { label: 'Result', value: 'DNF' }, details: [['Reason', reason]], insight: this.meta.engineering })
    }

    abort()
    {
        if(this.state !== 'idle' && this.state !== 'done') this.onEnd && this.onEnd()
        this.state = 'idle'
        this.car.hold = false
    }

    // Called by the game's HUD each frame
    status() { return { timer: this.state === 'running' ? this.elapsed : null, lines: [] } }
}
