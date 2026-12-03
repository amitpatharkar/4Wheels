const KEY = '4wheels:v1'

const defaults = () => ({
    days: {},
    settings: { drive: 'arcade', abs: true, tcs: true, esc: true, autoGear: true, steerAssist: 0.6, sound: true, camera: 'iso', units: 'kmh', seenIntro: false, v: 2 }
})

export class Storage
{
    constructor()
    {
        this.data = defaults()
        try
        {
            const raw = localStorage.getItem(KEY)
            if(raw)
            {
                const parsed = JSON.parse(raw)
                this.data = { ...defaults(), ...parsed, settings: { ...defaults().settings, ...(parsed.settings || {}) } }
                // v2: new default camera (diagonal top view)
                if((parsed.settings || {}).v !== 2) { this.data.settings.camera = 'iso'; this.data.settings.v = 2 }
            }
        }
        catch(e) { /* private mode / blocked storage: play without persistence */ }
    }

    save()
    {
        try { localStorage.setItem(KEY, JSON.stringify(this.data)) }
        catch(e) { /* ignore */ }
    }

    get settings() { return this.data.settings }

    day(key)
    {
        if(!this.data.days[key]) this.data.days[key] = { results: {}, number: 0 }
        return this.data.days[key]
    }

    record(dayKey, number, activityId, result)
    {
        const d = this.day(dayKey)
        d.number = number
        const prev = d.results[activityId]
        const entry = prev || { best: 0, attempts: 0, first: result.score }
        entry.attempts++
        entry.last = result.score
        let improved = false
        if(!prev || result.score > entry.best)
        {
            entry.best = result.score
            entry.primary = result.primary
            improved = true
        }
        d.results[activityId] = entry
        this.save()
        return { entry, improved, isFirst: !prev }
    }

    total(dayKey)
    {
        const d = this.data.days[dayKey]
        if(!d) return 0
        return Object.values(d.results).reduce((a, r) => a + (r.best || 0), 0)
    }

    stats()
    {
        const days = Object.entries(this.data.days).filter(([k, d]) => !k.startsWith('practice') && Object.keys(d.results).length > 0)
        const numbers = days.map(([, d]) => d.number).filter((n) => n > 0).sort((a, b) => a - b)
        let streak = 0, best = 0, run = 0, prev = null
        for(const n of numbers)
        {
            run = prev !== null && n === prev + 1 ? run + 1 : 1
            best = Math.max(best, run)
            prev = n
        }
        // current streak only counts if it reaches today or yesterday
        streak = run
        const totals = days.map(([k]) => this.total(k))
        return {
            played: days.length,
            streak,
            bestStreak: best,
            lastNumber: prev,
            bestTotal: totals.length ? Math.max(...totals) : 0,
            average: totals.length ? Math.round(totals.reduce((a, b) => a + b, 0) / totals.length) : 0
        }
    }
}
