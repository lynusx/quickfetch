/* global window, document */
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright-core'

const require = createRequire(import.meta.url)
const electronExecutablePath = require('electron')

const argOut = process.argv
  .slice(2)
  .find((arg) => arg.startsWith('--out='))
  ?.slice('--out='.length)

const outDir = resolve(argOut || 'shots/visual')
const entryFile = resolve('out/main/index.cjs')

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

const navigateAndShot = async (page, hash, fileName, afterNav) => {
  await page.evaluate((targetHash) => {
    window.location.hash = targetHash
  }, hash)
  await wait(350)
  if (afterNav) await afterNav(page)
  await page.screenshot({ path: join(outDir, fileName) })
  console.log(`saved ${fileName}`)
}

const main = async () => {
  await mkdir(outDir, { recursive: true })
  const tempUserData = await mkdtemp(join(tmpdir(), 'qf-visual-'))

  let app
  try {
    const launchEnv = {
      ...process.env,
      QUICKFETCH_USER_DATA_DIR: tempUserData,
    }
    delete launchEnv['ELECTRON_RUN_AS_NODE']

    app = await electron.launch({
      executablePath: electronExecutablePath,
      args: [entryFile],
      env: launchEnv,
    })

    const page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await wait(600)

    await navigateAndShot(page, '#/el', 'el.png')
    await navigateAndShot(page, '#/aoi', 'aoi.png')
    await navigateAndShot(page, '#/xlsx', 'excel-empty.png')
    await navigateAndShot(page, '#/settings', 'settings-top.png')
    await navigateAndShot(
      page,
      '#/settings',
      'settings-storage.png',
      async (p) => {
        await p.evaluate(() => {
          const target = document.getElementById('storage')
          target?.scrollIntoView({ behavior: 'instant', block: 'center' })
        })
        await wait(250)
      },
    )

    console.log(`Visual screenshots written to: ${outDir}`)
  } finally {
    if (app) {
      await app.close().catch(() => undefined)
    }
    await rm(tempUserData, { recursive: true, force: true }).catch(
      () => undefined,
    )
  }
}

main().catch((error) => {
  console.error('Visual screenshot run failed:', error)
  process.exit(1)
})
