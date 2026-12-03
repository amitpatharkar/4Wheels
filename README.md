# 4Wheels Daily

**A daily driving puzzle with real vehicle physics.** Every day there is a new car, tyre compound, weather, time of day, circuit layout, drift road and set of challenge parameters, the same for everyone (like Wordle). Nine scored challenges test different parts of automotive engineering. Retry as often as you like: your best score of the day counts, and you can share a spoiler-free emoji grid.

🎮 **Play:** `https://amitpatharkar.github.io/4Wheels/` (GitHub Pages, see [Deployment](#deployment))

Example share card:

```
4Wheels #2 🔥 Apex Mid
🟩🟩🟨🟧🟩🟩🟨🟩🟩
🥇🥇🥈🥉🥇🥇🥈🥇🥇
7310/9000
```

## The nine challenges

| # | Challenge | What it measures | Engineering concept |
|---|-----------|------------------|---------------------|
| 1 | 🏁 **Drag Race** | reaction + elapsed time over 201 / 305 / 402 m | traction- vs power-limited acceleration, transbrake launch, gearing |
| 2 | 🛑 **Brake Test** | cross a speed trap ≥ target, stop on a line | peak friction at ~10-15 % slip, ABS, brake bias, d = v²/2μg |
| 3 | 🚧 **Slalom** | time through 7-10 cones (penalties for hits/misses) | transient load transfer, roll stiffness, yaw inertia |
| 4 | ⭕ **Skidpad** | one timed lap of a circle → lateral g = 4π²R/(g·t²) | steady-state cornering, load sensitivity, understeer |
| 5 | 💨 **Drift Run** | angle × speed × combo along a winding road | slip angle, friction circle, LSD, counter-steer |
| 6 | 🦘 **Long Jump** | distance off a kicker ramp, clean landing bonus | projectile motion, suspension rebound, wheel-inertia pitch |
| 7 | ⛰️ **Hill Climb** | time up a 16-32 % ramp of gravel / dirt / asphalt | grade resistance m·g·sinθ, rearward weight transfer |
| 8 | 🏎️ **Time Trial** | one lap of the procedurally generated circuit | racing line, cornering speed √(μgR), lap-time simulation |
| 9 | 🅿️ **Precision Park** | reverse bay, parallel or angled parking | Ackermann geometry, turning circle, low-speed kinematics |

Scores are 0-1000 per challenge (9000 per day): 🥇 850+, 🥈 650+, 🥉 400+. Pars are **not hand-tuned**. They come from physics for *today's* car on *today's* surface:

* A **point-mass lap-time simulator** (quasi-steady-state: corner speed from curvature, forward acceleration pass inside the friction ellipse, backward braking pass) on a **minimum-curvature racing line** for the circuit, slalom and hill climb.
* A **"ghost" robot run** of the full simulation in a hidden physics world for the drag race and the jump take-off speed.
* Closed-form physics for the skidpad (v = √(μgR) with downforce) and brake test.

## What changes every day

Seeded from the local date (`src/daily.js`):

* **Car**: one of 7 drivetrain archetypes (FWD hot hatch, 640 kg open-wheel F4 with wings, AWD rally car, open-diff V8 muscle car, 2-tonne diesel 4×4 pickup, dual-motor EV, mid-engine twin-turbo supercar with downforce). It never repeats two days running.
* **Tyres** (eco / street / sport / semi-slick, each with dry and wet μ), **weather** (sunny, overcast, drizzle, rain, heatwave) and **time of day** (lighting and sky).
* **Circuit**: a new closed Catmull-Rom track, 9-13 control points, smoothed to a minimum 16 m radius.
* **Drift road**: 4-6 alternating arcs of 24-42 m radius.
* Drag distance, brake target speed and stop margin, slalom cone count / spacing / stagger, skidpad radius, jump angle / height / run-up, hill gradient / length / surface, and parking type / gap / angle.

Want more? **Random practice** (`?seed=anything`, optionally `&car=rally`) or replay a past day with `?date=2026-12-01`.

## Two driving models

* **Arcade (default)**: grippy, playful toy-car handling. The mechanics are ported from Bruno Simon's folio-2025 vehicle (MIT, see `THIRD_PARTY_NOTICES.md`): Rapier's ray-cast vehicle controller, tall soft suspension you can pop with **Space** (and flip back over), constant steering, the car slowing by itself when you lift, and braking automatically when you press the opposite direction. Each car's power, weight, tyres and drag still set its acceleration, top speed and grip, and **Shift / B** is a handbrake that unloads the rear tyres for drifts.
* **Simulation**: the full vehicle-dynamics model described below. Switch in Pause → Driving.

Par times are always computed for the active model (ghost runs of that model and a matching performance envelope), so scores stay fair in both.

## The physics (Simulation model)

The car is a single Rapier rigid body (the sprung mass). Everything else is a custom vehicle-dynamics model in [`src/physics/vehicle.js`](src/physics/vehicle.js) running at a fixed **120 Hz**:

* **Suspension**: four ray-cast corners. Spring rates come from the ride frequency (k = m·(2πf)²) and damper rates from the damping ratio (c = 2ζ√(km)), with separate bump/rebound, a bump stop, and front/rear **anti-roll bars**. Squat, dive and body roll emerge from forces applied at the contact patches.
* **Tyres**: Pacejka "Magic Formula" curves with **combined slip** (normalised slip-vector method, so the friction circle emerges), **load sensitivity** (μ falls with Fz), surface friction and rolling resistance per surface (asphalt, concrete, gravel, dirt, grass). Slip ratio and slip angle use the standard low-speed floors. Wheel/tyre coupling is solved **semi-implicitly** for stability at 120 Hz.
* **Engine**: torque curves per engine, **turbo lag** and boost, rev limiter, engine braking, rotational inertia reflected through the gearbox (×ratio²). EVs have a constant-torque / constant-power motor and regenerative braking.
* **Driveline**: clutch slip at launch, gearbox ratios plus final drive, shift time (torque interruption), automatic shift logic or manual (Q/E), and **open / limited-slip / locked differentials** plus an AWD centre split and viscous coupling.
* **Brakes**: torque with front/rear bias, **ABS** (releases past ~14 % slip), handbrake on the rear axle, and a transbrake for drag launches.
* **Steering**: speed-sensitive lock, **Ackermann geometry**, and an assist (on by default) that does two things. A slip-angle limiter caps the steer angle at the bicycle-model optimum δ = atan(L·a<sub>max</sub>/v²) + α<sub>opt</sub>, so full keyboard input means peak cornering force instead of ploughing, and it opens by the body slip angle to leave room for counter-steer. A self-aligning term models the tyres' self-aligning torque when you let go of the wheel.
* **Chassis balance**: the anti-roll bars are split to hit a target **roll-stiffness distribution** (front share = front weight share + 8 %), so cars understeer gently at the limit instead of snapping into oversteer.
* **Aero**: drag ½ρC<sub>d</sub>Av² and front/rear downforce.
* **Traction control** cuts torque when a driven wheel's longitudinal or combined slip passes the peak.
* **Stability control (ESC)** detects over-rotation from body slip angle and yaw rate (against the μg/v limit), cuts torque and brakes the outside front wheel to create a correcting yaw moment. Traction and stability control switch off automatically for the Drift Run.

Press **T** in game for live telemetry: per-wheel load, slip ratio κ, slip angle α, steer angle and friction-circle usage, plus a g-g diagram. Press **G** for the spec sheet: torque/power curves, gear table with speed per gear and tractive force, spring rates, load transfer per g, turning circle, tyre curves, drag and downforce.

`node tools/physics-test.mjs` runs the model headless (0-100, 201/402 m, 100-0 braking, max lateral g for every car).

## Controls

| Key | Action |
|-----|--------|
| W / ↑ | throttle |
| S / ↓ | brake, then reverse when stopped (release and press again) |
| A D / ← → | steer |
| Space | handbrake / transbrake |
| Enter | start the challenge you're parked on |
| R | restart challenge / reset car |
| 1-9, 0 | teleport to a challenge / back to the hub |
| L | challenge list · G spec sheet · T telemetry · H help |
| C | camera (chase / high / hood / drone) · V look back · mouse wheel zoom |
| M | manual gearbox (Q / E shift) · N sound · Esc pause & assists |

Gamepads (standard mapping) and touch screens are supported.

## How it's made

* **3D models**: cars, cones, trees, bushes, rocks and flowers come from [Kenney](https://kenney.nl)'s **Car Kit** and **Nature Kit** (CC0 1.0 public domain; licence in `public/models/LICENSE-Kenney.txt`). They are re-shaded with toon materials, the vegetation is instanced with a wind-sway shader, and each car's four wheel nodes are driven by the physics (steering, spin, suspension travel).
* **World dressing**: smashable physics crate pyramids, tyre walls on the outside of the circuit's tight corners, lamp posts with glowing lanterns, campsites (tents, campfires, log stacks), ponds with lily pads, logs, stumps, mushrooms and pumpkins, and wind streaks drifting through the air.
* **Look**: cel-shaded (toon) materials, a warm palette, a high diagonal follow camera (V rotates it), and 120k instanced grass blades that wrap around the camera, sway in the wind, part around the car and stop at road edges (a mask drawn from the track layout).

* **Three.js** (WebGL) for rendering. Ramps, signs (canvas textures), sky dome, skid marks and a custom shader particle system for tyre smoke and dust are procedural.
* **Rapier** (`@dimforge/rapier3d-compat`, WASM) for rigid bodies, collisions (cones, parked cars, ramps, walls, trees) and ray casts.
* **Web Audio** synthesis: the engine note follows the firing frequency (rpm/60 × cylinders/2), with tyre squeal from slip, wind noise from v², turbo whistle and impacts. There are no audio files.
* **Vite** build, deployed by GitHub Actions to GitHub Pages. No backend: progress, streaks and settings live in `localStorage`.

```
src/
  physics/vehicle.js   vehicle dynamics (suspension, tyres, drivetrain, brakes, aero)
  physics/tire.js      Pacejka combined-slip tyre model
  physics/perf.js      point-mass lap-time simulator + racing line
  physics/ghost.js     robot runs of the real sim for pars
  activities/          the nine challenges and their scoring
  world/               world builder (surfaces, roads, props) and path queries
  render/              car models, environment, effects
  ui/                  HUD, telemetry, menus, garage, share card
  daily.js             seeded daily puzzle generation
tools/                 headless physics test, browser smoke test, robot driver test
```

### Inspiration: Bruno Simon's portfolio

This project began by studying [bruno-simon.com](https://bruno-simon.com) and its open-source code ([brunosimon/folio-2025](https://github.com/brunosimon/folio-2025), MIT). Highlights of how that site is built:

* Three.js with the WebGPU renderer and TSL node materials (falling back to WebGL), **Rapier** physics, Howler audio, Vite, and Blender models exported as GLB with KTX2 textures.
* A strict per-frame order: inputs → vehicle pre-physics → physics step → vehicle post-physics → camera → visuals (weather, day cycle, terrain, foliage, snow, tornado) → render.
* The car uses Rapier's built-in `DynamicRayCastVehicleController`: a constant "engine force" capped by a top speed, boost, preset suspension heights and an impulse "jump/flip".
* The world is split into areas (circuit with timer and leaderboard, bowling, projects, lab, career…) with around 35 achievements (flips, height, explosions, strike…).

4Wheels keeps the spirit (a toy-like world to drive around, with activities to discover) but swaps the arcade car for a real automotive model, and adds a daily puzzle structure with physics-derived scoring. No code or assets from that project are used.

## Development

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # outputs dist/
node tools/physics-test.mjs          # headless physics benchmark for all cars
npx vite preview --port 4173 &       # then:
node tools/bot.cjs ./shots           # robot driver plays all nine challenges
```

## Deployment

Live at **https://amitpatharkar.github.io/4Wheels/**. `.github/workflows/deploy.yml` builds with Vite, runs the headless physics check, and publishes `dist/` to the `gh-pages` branch, which GitHub Pages serves. The game is fully static and uses relative paths.
