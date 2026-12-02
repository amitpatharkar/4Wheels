// Headless smoke test: node tools/smoke.cjs <outDir> [url]
const { chromium } = require('playwright')
const out = process.argv[2] || '.'
const url = process.argv[3] || 'http://localhost:4173/'
;(async () => {
    const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
    const page = await browser.newPage({ viewport: { width: 1280, height: 760 } })
    const errors = []
    page.on('console', (m) => { if(m.type() === 'error' || m.type() === 'warning') errors.push(m.type() + ': ' + m.text().slice(0, 300)) })
    page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message + '\n' + (e.stack || '').slice(0, 600)))
    await page.goto(url, { waitUntil: 'load' })
    await page.waitForFunction(() => window.__game, null, { timeout: 60000 }).catch(() => {})
    await page.waitForTimeout(2500)
    await page.screenshot({ path: `${out}/01-intro.png` })
    await page.keyboard.press('Enter')
    await page.waitForTimeout(800)
    await page.keyboard.down('ArrowUp'); await page.waitForTimeout(2500); await page.keyboard.up('ArrowUp')
    await page.screenshot({ path: `${out}/02-driving.png` })
    await page.keyboard.press('KeyT')
    await page.keyboard.down('ArrowUp'); await page.keyboard.down('ArrowLeft'); await page.waitForTimeout(1500)
    await page.screenshot({ path: `${out}/03-telemetry.png` })
    await page.keyboard.up('ArrowUp'); await page.keyboard.up('ArrowLeft')
    await page.keyboard.press('KeyT')
    for(let i = 1; i <= 9; i++)
    {
        await page.keyboard.press('Digit' + i)
        await page.waitForTimeout(700)
        await page.screenshot({ path: `${out}/1${i}-pad.png` })
    }
    const info = await page.evaluate(() => {
        const g = window.__game
        return { daily: { car: g.spec.name, weather: g.daily.weather.id, tire: g.daily.tire.id, tod: g.daily.timeOfDay }, ideals: g.activities.map((a) => [a.meta.id, a.ideal || a.par || a.idealDist]), pos: g.car.position.toArray() }
    })
    console.log(JSON.stringify(info))
    console.log('ERRORS:\n' + errors.slice(0, 30).join('\n'))
    await browser.close()
})()
