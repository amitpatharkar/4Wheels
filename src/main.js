import RAPIER from '@dimforge/rapier3d-compat'
import './style.css'
import { createDaily, dayKey } from './daily.js'
import { VEHICLES } from './vehicles.js'
import { Storage } from './storage.js'
import { Game } from './game.js'
import { loadAssets } from './assets.js'

async function boot()
{
    const params = new URLSearchParams(location.search)
    const seed = params.get('seed')
    let date = new Date()
    // Archive: ?date=YYYY-MM-DD lets you replay a past day (never a future one)
    const dateParam = params.get('date')
    if(dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam))
    {
        const [y, m, d] = dateParam.split('-').map(Number)
        const wanted = new Date(y, m - 1, d)
        if(wanted <= date && wanted >= new Date(2026, 11, 1)) date = wanted
    }

    const bar = document.querySelector('.loading-bar i')
    await Promise.all([
        RAPIER.init(),
        loadAssets((p) => { if(bar) { bar.style.animation = 'none'; bar.style.width = Math.round(p * 100) + '%' } })
    ])
    const daily = createDaily({ date, seed })
    // Practice mode can force a specific car: ?seed=abc&car=rally
    const carParam = params.get('car')
    if(seed && carParam && VEHICLES.some((v) => v.id === carParam)) daily.vehicleId = carParam

    const storage = new Storage()
    const game = new Game({ RAPIER, daily, storage, container: document.getElementById('app') })
    game.init()
    game.input.bindTouch(document.getElementById('touch'))
    if(window.matchMedia('(pointer: coarse)').matches) document.body.classList.add('touch')
    window.__game = game

    const loading = document.getElementById('loading')
    loading.classList.add('done')
    setTimeout(() => loading.remove(), 600)
}

boot().catch((err) =>
{
    console.error(err)
    const loading = document.getElementById('loading')
    if(loading) loading.querySelector('p').textContent = 'Could not start: ' + err.message + ' (WebGL 2 and WebAssembly are required)'
})

export { dayKey }
