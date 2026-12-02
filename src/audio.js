// Synthesised audio: no samples needed. The engine note follows the firing
// frequency (rpm/60 × cylinders/2), the tyre squeal follows slip, wind follows speed².
export class AudioEngine
{
    constructor()
    {
        this.ctx = null
        this.enabled = true
        this.volume = 0.6
    }

    start(spec)
    {
        if(!this.ctx)
        {
            const AC = window.AudioContext || window.webkitAudioContext
            if(!AC) return
            this.ctx = new AC()
            this.master = this.ctx.createGain()
            this.master.gain.value = this.enabled ? this.volume : 0
            this.master.connect(this.ctx.destination)
            this.noiseBuffer = this.makeNoise()
        }
        if(this.ctx.state === 'suspended') this.ctx.resume()
        this.setVehicle(spec)
    }

    makeNoise()
    {
        const len = this.ctx.sampleRate * 2
        const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate)
        const data = buf.getChannelData(0)
        for(let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1
        return buf
    }

    noiseSource()
    {
        const src = this.ctx.createBufferSource()
        src.buffer = this.noiseBuffer
        src.loop = true
        src.start()
        return src
    }

    setVehicle(spec)
    {
        if(!this.ctx) return
        if(this.nodes) for(const n of this.nodes) { try { n.stop && n.stop() } catch(e) {} try { n.disconnect() } catch(e) {} }
        this.nodes = []
        const c = this.ctx
        this.spec = spec
        const ev = spec.engine.type === 'ev'

        // Engine: two detuned oscillators → waveshaper → lowpass
        this.engineGain = c.createGain()
        this.engineGain.gain.value = 0
        this.engineFilter = c.createBiquadFilter()
        this.engineFilter.type = 'lowpass'
        this.engineFilter.Q.value = ev ? 4 : 1.2
        const shaper = c.createWaveShaper()
        const curve = new Float32Array(1024)
        for(let i = 0; i < 1024; i++) { const x = i / 512 - 1; curve[i] = Math.tanh(x * (ev ? 1 : 2.4)) }
        shaper.curve = curve
        this.osc1 = c.createOscillator()
        this.osc2 = c.createOscillator()
        this.osc3 = c.createOscillator()
        this.osc1.type = ev ? 'sine' : 'sawtooth'
        this.osc2.type = ev ? 'triangle' : 'square'
        this.osc3.type = ev ? 'sine' : 'sawtooth'
        const g1 = c.createGain(); g1.gain.value = ev ? 0.4 : 0.5
        const g2 = c.createGain(); g2.gain.value = ev ? 0.2 : 0.3
        const g3 = c.createGain(); g3.gain.value = ev ? 0.15 : 0.18
        this.osc1.connect(g1).connect(shaper)
        this.osc2.connect(g2).connect(shaper)
        this.osc3.connect(g3).connect(shaper)
        shaper.connect(this.engineFilter).connect(this.engineGain).connect(this.master)
        this.osc1.start(); this.osc2.start(); this.osc3.start()

        // Intake / exhaust noise
        const intake = this.noiseSource()
        this.intakeFilter = c.createBiquadFilter()
        this.intakeFilter.type = 'bandpass'
        this.intakeFilter.Q.value = 0.8
        this.intakeGain = c.createGain()
        this.intakeGain.gain.value = 0
        intake.connect(this.intakeFilter).connect(this.intakeGain).connect(this.master)

        // Tyre squeal
        const sq = this.noiseSource()
        this.squealFilter = c.createBiquadFilter()
        this.squealFilter.type = 'bandpass'
        this.squealFilter.frequency.value = 950
        this.squealFilter.Q.value = 9
        this.squealGain = c.createGain()
        this.squealGain.gain.value = 0
        sq.connect(this.squealFilter).connect(this.squealGain).connect(this.master)

        // Gravel/grass rumble
        const rb = this.noiseSource()
        this.rumbleFilter = c.createBiquadFilter()
        this.rumbleFilter.type = 'lowpass'
        this.rumbleFilter.frequency.value = 380
        this.rumbleGain = c.createGain()
        this.rumbleGain.gain.value = 0
        rb.connect(this.rumbleFilter).connect(this.rumbleGain).connect(this.master)

        // Wind
        const wd = this.noiseSource()
        this.windFilter = c.createBiquadFilter()
        this.windFilter.type = 'lowpass'
        this.windFilter.frequency.value = 700
        this.windGain = c.createGain()
        this.windGain.gain.value = 0
        wd.connect(this.windFilter).connect(this.windGain).connect(this.master)

        // Turbo whistle
        this.turboOsc = c.createOscillator()
        this.turboOsc.type = 'sine'
        this.turboGain = c.createGain()
        this.turboGain.gain.value = 0
        this.turboOsc.connect(this.turboGain).connect(this.master)
        this.turboOsc.start()

        this.nodes.push(this.osc1, this.osc2, this.osc3, intake, sq, rb, wd, this.turboOsc, this.engineGain, this.intakeGain, this.squealGain, this.rumbleGain, this.windGain, this.turboGain)
    }

    update(sim)
    {
        if(!this.ctx || !this.osc1) return
        const t = this.ctx.currentTime
        const e = this.spec.engine
        const d = sim.drivetrain
        const ev = e.type === 'ev'
        const k = 0.05
        if(ev)
        {
            const f = 80 + d.rpm / 60 * 3
            this.osc1.frequency.setTargetAtTime(f, t, k)
            this.osc2.frequency.setTargetAtTime(f * 2.01, t, k)
            this.osc3.frequency.setTargetAtTime(f * 3.5, t, k)
            this.engineFilter.frequency.setTargetAtTime(1200 + d.rpm * 0.2, t, k)
            const load = Math.abs(d.engineTorque) / e.peakTorque
            this.engineGain.gain.setTargetAtTime(0.03 + load * 0.1 + Math.min(0.06, d.rpm / 300000), t, k)
            this.intakeGain.gain.setTargetAtTime(0, t, k)
        }
        else
        {
            const firing = d.rpm / 60 * e.cylinders / 2
            this.osc1.frequency.setTargetAtTime(firing, t, k * 0.5)
            this.osc2.frequency.setTargetAtTime(firing * 0.5, t, k * 0.5)
            this.osc3.frequency.setTargetAtTime(firing * 1.505, t, k * 0.5)
            const thr = d.throttle
            this.engineFilter.frequency.setTargetAtTime(280 + thr * 1800 + d.rpm * 0.22, t, k)
            this.engineGain.gain.setTargetAtTime((0.11 + thr * 0.16) * (d.limiter ? 0.6 + Math.random() * 0.4 : 1), t, 0.03)
            this.intakeFilter.frequency.setTargetAtTime(300 + d.rpm * 0.35, t, k)
            this.intakeGain.gain.setTargetAtTime(thr * 0.05, t, k)
        }
        if(e.turbo)
        {
            this.turboOsc.frequency.setTargetAtTime(2400 + d.boost * 5200, t, k)
            this.turboGain.gain.setTargetAtTime(d.boost * 0.012, t, k)
        }

        let squeal = 0, rough = 0
        for(const w of sim.wheels)
        {
            if(!w.inContact) continue
            const paved = w.surface && (w.surface.id === 'asphalt' || w.surface.id === 'concrete')
            const over = Math.max(0, w.usage - 1.05)
            if(paved) squeal = Math.max(squeal, Math.min(1, over * 0.7) * Math.min(1, w.Fz / 2500))
            else rough = Math.max(rough, Math.min(1, sim.speed / 15))
        }
        this.squealGain.gain.setTargetAtTime(squeal * 0.12, t, 0.04)
        this.squealFilter.frequency.setTargetAtTime(800 + squeal * 500, t, 0.05)
        this.rumbleGain.gain.setTargetAtTime(rough * 0.22, t, 0.08)
        const sp = sim.speed
        this.windGain.gain.setTargetAtTime(Math.min(0.2, sp * sp / 12000), t, 0.1)
    }

    beep(freq = 660, dur = 0.15, vol = 0.25, type = 'square')
    {
        if(!this.ctx) return
        const t = this.ctx.currentTime
        const o = this.ctx.createOscillator()
        const g = this.ctx.createGain()
        o.type = type
        o.frequency.value = freq
        g.gain.setValueAtTime(vol, t)
        g.gain.exponentialRampToValueAtTime(0.001, t + dur)
        o.connect(g).connect(this.master)
        o.start(t)
        o.stop(t + dur + 0.02)
    }

    thud(strength = 1)
    {
        if(!this.ctx) return
        const t = this.ctx.currentTime
        const src = this.ctx.createBufferSource()
        src.buffer = this.noiseBuffer
        const f = this.ctx.createBiquadFilter()
        f.type = 'lowpass'
        f.frequency.value = 220 + strength * 300
        const g = this.ctx.createGain()
        g.gain.setValueAtTime(Math.min(0.6, 0.15 * strength), t)
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.35)
        src.connect(f).connect(g).connect(this.master)
        src.start(t, Math.random())
        src.stop(t + 0.4)
    }

    chime(good = true)
    {
        const notes = good ? [523, 659, 784, 1046] : [392, 330, 262]
        notes.forEach((n, i) => setTimeout(() => this.beep(n, 0.22, 0.18, 'triangle'), i * 110))
    }

    setEnabled(on)
    {
        this.enabled = on
        if(this.master) this.master.gain.value = on ? this.volume : 0
    }
}
