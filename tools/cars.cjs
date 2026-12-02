// Renders every vehicle for a visual check: node tools/cars.cjs <outDir>
const { chromium } = require('playwright')
const out = process.argv[2] || '.'
;(async () => {
    const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
    const ids = ['hatch', 'roadster', 'rally', 'muscle', 'pickup', 'ev', 'super']
    for(const id of ids)
    {
        const page = await browser.newPage({ viewport: { width: 640, height: 400 } })
        page.on('pageerror', (e) => console.log('ERR', id, e.message))
        await page.goto(`http://localhost:4173/?seed=look&car=${id}`)
        await page.waitForFunction(() => window.__game, null, { timeout: 60000 })
        await page.keyboard.press('Enter')
        await page.evaluate(() => { const g = window.__game; g.rig.mode = 'chase'; g.rig.orbitTarget = 2.3; g.rig.zoom = 0.8 })
        await page.waitForTimeout(2500)
        await page.screenshot({ path: `${out}/car-${id}.png` })
        await page.close()
    }
    await browser.close()
})()
