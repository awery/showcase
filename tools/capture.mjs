// Retakes the screenshots in images/ by playing each live site for a moment.
//
//   npm install
//   npm run capture                     all of them
//   npm run capture -- ants baja-racer  only these
//
// Needs Google Chrome and ImageMagick (`magick`). Use a machine with a graphics
// card: several of the games are in 3D and crawl without one.
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const SITE = 'https://awery.github.io';
const IMAGES = fileURLToPath(new URL('../images/', import.meta.url));
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** How to get each site to a good moment. The site is opened at `path`, then `play` runs. */
const SCENES = {
  'baja-racer': {
    path: '?auto&nomenu&track=mesa',
    async play(page) {
      await page.waitForFunction(() => window.__ready, null, { timeout: 90_000 });
      await page.waitForFunction(() => window.game.race.raceTime > 3, null, { timeout: 60_000 });
    },
  },
  aeronaute: {
    async play(page) {
      await page.getByText('Take to the air').click();
      await wait(1500);
      for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Take aboard' }).first().click();
      await page.getByRole('button', { name: 'Cast off' }).click();
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.down('ArrowUp');
      await wait(3600);
      await page.keyboard.up('ArrowUp');
      await wait(2200);
    },
  },
  'fire-fighter': {
    path: '?craft=plane',
    async play(page) {
      await page.getByText('Start mission').click();
      await wait(12_000);
      await page.keyboard.down('Space');
      await wait(1300);
    },
  },
  'prison-escape': {
    async play(page) {
      await page.getByText('Pinecrest').click();
      await page.getByText('Lights out').click();
      await wait(800);
      // Out of the cell and into the corridor, next to a locker.
      await page.evaluate(() => Object.assign(window.__game.player, { x: 12.5, y: 8.5 }));
      await wait(1100);
    },
  },
  'space-program': {
    path: '?autopilot&mode=pilot',
    async play(page) {
      await page.getByText('First orbit').click();
      await page.getByText('Go to the launch pad').click();
      // Closer than usual and level with the rocket, so that the sky behind it is space.
      await page.evaluate(() => {
        Object.assign(window.game.renderer.flightCamera.state, { azimuth: -0.3, elevation: 0, distance: 75 });
      });
      // The autopilot flies it; stop 102 km up, just before the nose cone comes off.
      await page.waitForFunction(() => {
        const { x, y, z } = window.game.sim.vessel.r;
        return Math.hypot(x, y, z) - 6_371_000 > 102_000;
      }, null, { timeout: 120_000 });
    },
  },
  'tinker-wings': {
    async play(page) {
      await page.evaluate(() => {
        window.TW.save.settings.sound = false;
        window.TW.Flight.start('rings');
      });
      await wait(400);
      await page.keyboard.down('KeyW');
      // Skip the take-off: start in the air, lined up with the second hoop.
      await page.evaluate(() => {
        const flight = window.TW.Flight;
        const [first, second] = flight.m.rings;
        first.hit = true;
        flight.throttle = 1;
        flight.m.lastX = second.x - 62;
        flight.craft.place(second.x - 62, second.y - 7, 32);
      });
      await page.waitForFunction(() => window.TW.Flight.craft.pos.x > window.TW.Flight.m.rings[1].x - 11);
    },
  },
  'block-breaker': {
    path: '?seed=20261205&map=village',
    async play(page) {
      await page.waitForFunction(() => window.game?.menu, null, { timeout: 60_000 });
      await wait(2500);
      // An arcade round against seven tanks; the gun follows the enemy it points at.
      await page.evaluate(() => {
        const { game } = window;
        Object.assign(game.settings, {
          mode: 'arcade', bots: 7, roundMinutes: 3, difficulty: 'medium',
          keyboardAim: true, aimAssist: true, quality: 'high', qualityChosen: true,
        });
        game.settingsChanged();
        game.arcade();
      });
      await page.waitForFunction(() => window.game.mode === 'playing' && window.game.round?.running, null, { timeout: 30_000 });
      // Driving a little puts away the help about the keys.
      await page.keyboard.down('KeyW');
      await wait(400);
      await page.keyboard.up('KeyW');
      // A fight on the village square: the player in the middle with a few rockets, as if
      // from a crate, two tanks across it, and the others held still.
      await page.evaluate(() => {
        const { game } = window;
        const square = game.round.arena;
        game.fighters[0].tank.place(game.world, square.x, square.z, 0);
      });
      await wait(1500);
      await page.evaluate(() => {
        const { game } = window;
        const [me, near, far, ...rest] = game.fighters;
        for (const fighter of [near, far, ...rest]) {
          fighter.bot = null;
          Object.assign(fighter.intent.controls, { throttle: 0, steer: 0, boost: false });
          fighter.intent.fire = false;
        }
        const at = me.tank.state;
        const gun = me.tank.getBarrelDirection(me.aim.clone());
        const length = Math.hypot(gun.x, gun.z);
        const [fx, fz] = [gun.x / length, gun.z / length];
        // On the cobbles near a spot ahead, not on a roof.
        const put = (fighter, ahead, side) => {
          for (const [a, s] of [[0, 0], [-2, 0], [0, -2], [0, 2], [-4, 0], [-2, -3], [-2, 3], [-6, 0]]) {
            const x = at.x + fx * (ahead + a) - fz * (side + s);
            const z = at.z + fz * (ahead + a) + fx * (side + s);
            fighter.tank.place(game.world, x, z, at.yaw + Math.PI * 0.8);
            if (Math.abs(fighter.tank.state.y - at.y) < 0.6) break;
          }
        };
        put(near, 16, 2);
        put(far, 22, -7);
        // The others wait behind the player, out of the way of the gun.
        rest.forEach((fighter, i) => put(fighter, -40, (i - 2) * 8));
        // The two in front turn their guns on the player but hold their fire, so that
        // nothing knocks the player's tank about before the picture.
        for (const fighter of [near, far]) {
          fighter.intent.aimMode = 'point';
          Object.assign(fighter.intent.aimPoint, { x: at.x, y: at.y + 1, z: at.z });
        }
        me.weapons.ammo[3] = 6;
      });
      await wait(1500);
      await page.keyboard.press('Digit4'); // rockets
      await page.keyboard.down('Space');
      // Just after the first rocket is fired.
      await page.waitForFunction(() => window.game.fighters[0].weapons.ammo[3] < 6);
      await wait(100);
    },
  },
  'engine-workbench': {
    path: '?engine=v8-crossplane',
    async play(page) {
      await page.waitForFunction(() => window.bench?.instance, null, { timeout: 60_000 });
      await wait(3000);
      await page.getByText('Auto-start').first().click();
      await wait(15_000); // the start procedure, then the engine idling
      // Close both side panels, so that the cutaway fills the picture.
      await page.evaluate(() => {
        const app = document.getElementById('app');
        for (const el of [app, ...app.children]) el.classList.add('side-hidden', 'inst-hidden');
      });
      await wait(800);
    },
  },
  'wind-tunnel': {
    path: '#ex30',
    async play(page) {
      await page.waitForFunction(() => window.app?.tunnel, null, { timeout: 60_000 });
      // The speed of the air behind the car, and all three panels closed.
      await page.getByRole('radio', { name: 'Speed', exact: true }).click();
      for (const panel of ['shapes', 'controls', 'numbers']) {
        await page.getByRole('button', { name: `Show or hide the ${panel}` }).click();
      }
      await page.mouse.move(5, 5);
      await wait(10_000); // until the smoke has crossed the tunnel and the wake has formed
    },
  },
  'wave-tank': {
    path: '?try=prism&step=2',
    async play(page) {
      await page.waitForFunction(() => window.tank, null, { timeout: 60_000 });
      // White light through a prism, with all three panels closed.
      for (const panel of ['experiments', 'controls', 'numbers']) {
        await page.getByRole('button', { name: `Show or hide the ${panel}` }).click();
      }
      await page.mouse.move(5, 5);
      await wait(10_000); // until the light has crossed the tank and the colours have settled
    },
  },
  'power-plant': {
    // The plant opens at full power; the reactor with a quarter cut away, the side panels put away.
    path: '?cut=reactor&dock=0&side=0&inst=0',
    async play(page) {
      await page.waitForFunction(() => window.bench?.instance, null, { timeout: 120_000 });
      await wait(8000); // until the simulation has settled and the flows fill the pipes
    },
  },
  'water-cycle': {
    path: '?region=netherlands&debug&lang=en',
    async play(page) {
      await page.waitForFunction(() => window.__weatherMachine);
      await page.evaluate(() => {
        const machine = window.__weatherMachine;
        machine.set({ sun: 0.9 });
        machine.fastForward(14);
        machine.set({ sun: 0.9, wind: 0.8 });
        machine.fastForward(9);
      });
      // The "new sticker" messages come one after the other, 7 seconds each.
      await page.waitForFunction(() => document.querySelector('.toast').hidden, null, { timeout: 90_000 });
    },
  },
  ants: {
    async play(page) {
      await page.getByText('Start the colony').click();
      // Ten days of digging, with plenty to eat, ending at midday.
      await page.evaluate(() => {
        const { Sim, __ants } = window;
        const colony = __ants.S;
        for (let tick = 0; tick < Sim.DAY * 12; tick++) {
          if (tick % 2000 === 0) {
            for (const food of Object.keys(Sim.FOODS)) Sim.dropFood(colony, food, Math.floor(Sim.W / 2 + Math.random() * 60 - 30));
          }
          Sim.step(colony);
          if (tick > Sim.DAY * 10 && Math.abs(Sim.tod(colony) - 0.22) < 0.01) break;
        }
      });
      await wait(6500); // until the news messages are gone
    },
  },
  'body-explorer': {
    path: '3d/?lang=en',
    async play(page) {
      await page.waitForSelector('.loading.done', { state: 'attached' });
      await page.locator('#spin').click(); // stop the turntable
      await page.locator('#panel button').filter({ hasText: /^Heart$/ }).click();
      await wait(2500);
      // Back away from the heart, turn the body a little, then take the pointer off it.
      await page.mouse.move(600, 330);
      for (let i = 0; i < 5; i++) {
        await page.mouse.wheel(0, 240);
        await wait(150);
      }
      await page.mouse.move(600, 250);
      await page.mouse.down();
      await page.mouse.move(520, 250, { steps: 10 });
      await page.mouse.up();
      await page.mouse.move(5, 5);
      await wait(1500);
    },
  },
};

/** One picture per site in the shape of a laptop screen, and a wide one for link previews. */
const SHOTS = Object.keys(SCENES).map((slug) => ({ slug, name: slug, width: 1280, height: 800 }));
SHOTS.unshift({ slug: 'baja-racer', name: 'baja-racer-wide', width: 1680, height: 700 });

async function capture(browser, { slug, name, width, height }) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1.25, locale: 'en-GB' });
  try {
    const page = await context.newPage();
    page.on('pageerror', (error) => console.log(`  ${slug}: ${error.message}`));
    page.on('requestfailed', (request) => console.log(`  ${slug}: ${request.url()} ${request.failure().errorText}`));
    page.setDefaultTimeout(20_000);
    await page.goto(`${SITE}/${slug}/${SCENES[slug].path ?? ''}`, { waitUntil: 'load', timeout: 60_000 });
    await wait(1500);
    await SCENES[slug].play(page);
    const png = `${IMAGES}${name}.png`;
    await page.screenshot({ path: png });
    execFileSync('magick', [png, '-quality', '82', `${IMAGES}${name}.webp`]);
    rmSync(png);
    console.log(`${name}.webp`);
  } finally {
    await context.close();
  }
}

const wanted = process.argv.slice(2);
const unknown = wanted.filter((slug) => !SCENES[slug]);
if (unknown.length) {
  console.error(`Unknown: ${unknown.join(', ')}. Choose from: ${Object.keys(SCENES).join(', ')}`);
  process.exit(1);
}

const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--enable-gpu', '--use-angle=gl-egl', '--ignore-gpu-blocklist', '--mute-audio'],
});
let failed = 0;
for (const shot of SHOTS) {
  if (wanted.length && !wanted.includes(shot.slug)) continue;
  for (let attempt = 1; ; attempt++) {
    try {
      await capture(browser, shot);
      break;
    } catch (error) {
      console.log(`${shot.name}: ${error.message.split('\n')[0]}`);
      if (attempt < 3) continue;
      failed++;
      break;
    }
  }
}
await browser.close();
process.exitCode = failed ? 1 : 0;
