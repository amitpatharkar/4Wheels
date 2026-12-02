// Renders every vehicle driving, for a visual check: node tools/cars.cjs <outDir> [ids]
const { chromium } = require('playwright')
const out = process.argv[2] || '.'
const ids = (process.argv[3] || 'hatch,roadster,rally,muscle,pickup,ev,super').split(',')
;(async () => {
    const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
    for(const id of ids)
    {
        const page = await browser.newPage({ viewport: { width: 900, height: 560 } })
        page.on('pageerror', (e) => console.log('ERR', id, e.message))
        await page.goto(`http://localhost:4173/?seed=look&car=${id}`)
        await page.waitForFunction(() => window.__game, null, { timeout: 60000 })
        await page.keyboard.press('Enter')
        await page.evaluate(() => { const g = window.__game; g.placeCar(40, 30, Math.PI * 0.75); g.rig.zoom = 0.55; g.autopilot = () => ({ throttle: 0.35, brake: 0, steer: 0.25, handbrake: 0 }) })
        await page.waitForTimeout(3500)
        await page.screenshot({ path: `${out}/car-${id}.png` })
        await page.close()
    }
    await browser.close()
})()
