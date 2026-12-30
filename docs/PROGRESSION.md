# Progression, abilities, events and bosses

## Levels and XP
Level cap 30. XP to go from level L to L+1 is `100 + 55(L-1) + 6(L-1)²` (100 at level 1, 865 at 10, 3861 at 29).
Each level gives 1 skill point (2 on every fifth level) and 1 stat point. The full tree costs 46 points and a level-30 hero has 36, so builds differ. Resetting skills or stats is free.

| Source | XP | Limits |
|---|---|---|
| Street incident | 80–220, +30 if a civilian was helped, ×1.25 with a partner | repeats of one type within 10 min pay 100/75/50/35/20% |
| Alien defeated | 12–90 | quarter pay after 60 in 10 min |
| Boss | 800–1300, ×1.2 co-op | diminishing per boss within 10 min |
| Invasion repelled | +700 | diminishing |
| Ring course (3) | 120–160 | diminishing |
| Hidden find (glimmer) | 60 | once per profile |
| Achievements (19) | 0–600 | once |

All tables are in `src/shared/rpg/defs.ts`.

## Stats (0–10 each)
Strength (melee damage, heavy shockwave) · Agility (run speed, air control, dodge cooldown) · Swing Control (steering, pumping, anchor reach) · Stamina (maximum) · Web Efficiency (web cost, cooldowns) · Recovery (stamina and composure regeneration, landing recovery).

## Skills
- **Traversal:** Advanced Swinging, Momentum Mastery, Air Dash, Double Air Dash, Wall Running, Wall Launch, Zip Mastery, Precision Landing, Aerial Recovery, Skyrush.
- **Combat:** Enhanced Punch, Combo Mastery, Heavy Impact, Aerial Strike, Dodge Mastery, Counter Attack, Web Restraint, Multi-Target Web, Ground Impact, Tempest Bind.
- **Technology:** Web Capacity, Regeneration, Targeting, Web Trap, Multi-Web Attachment, Enemy Detection, Web Burst, Threat Awareness, Improved Cooldowns, Aegis Lattice.

## Controls added
| Action | Keys |
|---|---|
| Character menu | M or Tab (or tap the level badge) |
| Air dash / wall launch (on a wall) | Z |
| Aerial recovery | Space while falling fast |
| Skyrush | H |
| Aerial Strike | B while above 4 m |
| Multi-web / trap / burst | Y / J / K |
| Tempest Bind / Aegis | U / I |
| Help a downed teammate | E |
| Brace for a hero landing | hold E while landing from 5 m or more |

Touch: Dash, plus three ability buttons you assign in Character → Abilities. Position, size, opacity and sensitivity are in Settings → Mobile.

## Landings
Chosen from fall height, vertical and horizontal speed, how you arrived and your input: normal, running, heavy (≥15 m or ≥29 m/s), hero (≥18 m, or ≥5 m holding E; needs level 6 or Precision Landing), swing, wall and precision. Long falls brace first. A jump cancels the tail of any landing.

## Events and bosses
Lifecycle: idle → warning → approaching → active (invasion waves) → boss → victory/defeat → idle. One event per room. Start one in Character → City events, or wait: the first arrives after 4 minutes, then every few minutes. **Travel there** takes you to it.

| Boss | Where | How to beat it |
|---|---|---|
| Tentacle Architect | park (south) | web 2, 3, then 4 limbs to expose the core; jump the sweep |
| Sky Reaver | midtown | web the skiff until it stalls; phase 2 rooftops, phase 3 on foot |
| Vhor'Kaal, Alien Overlord | end of invasion | phase 2 shield: clear the guard or web a relay; phase 3 get airborne for the nova |
| Siege Engine | park (north) | strike the rear vents |

Webbing a glowing relay near a boss stuns it (30 s recharge). Health scales +60% per extra hero. A boss is lost after 9 minutes, or 90 seconds with nobody nearby. Rewards need real participation.

## Authority and persistence
The server owns event timing, positions, health, phases, cooldowns, ability unlocks, XP and unlock requests. Clients send only intents (`act`, `unlock`, `stat`, `event`, `rally`).

Single player runs in a private, hidden server room. If no server answers within 4.5 s the game plays offline with a **separate** profile in `localStorage`. That profile is editable by its owner, stays in that browser, and is never uploaded.

Online identity is a random secret key kept in the browser; only its SHA-256 is stored. Anyone holding the key holds the profile. It can be copied to another device from Character → Overview. There are no accounts or passwords.
