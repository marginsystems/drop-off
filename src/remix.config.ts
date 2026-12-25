// The numbers and words that are fun to change, in one place. The game reads them from here and only here.
// Change values, never delete keys. REMIX.md explains the rest: models, colours in shaders, sounds, the reef.
//
// Units: metres, seconds, metres a second. x is right, y is up (the surface is y = 0, deeper is more negative)
// and -z leads away from the shore into deep water. Colours are 0xRRGGBB, bio-sense colours are [red, green, blue]
// light, where 1 is normal and more glows.

type Place = [x: number, y: number, z: number];
type Glow = [red: number, green: number, blue: number];

export const REMIX = {
  /** The fish you are. */
  player: {
    /** Where a dive starts, and where the shark sends you back to. Keep it in open water above the reef. */
    start: [-8.28, -5.93, 6.25] as Place,
    /** Push of W and S. 11.2 swims about 4.8 m/s. 5 to 25. */
    swimPower: 11.2,
    /** Push of A and D. 3 to 15. */
    strafePower: 6.5,
    /** Push of E and Q. 3 to 15. */
    risePower: 6.2,
    /** How fast the water brakes you. Low glides, high stops at once. 1.2 to 5. */
    drag: 2.35,
    /** Speed one dash adds, in m/s. 2 to 12. */
    dashSpeed: 5.4,
    /** Shortest time between two dashes. 0.2 to 3. */
    dashPause: 0.55,
    /** Part of the full energy (1) that a dash costs. A dash needs more than 0.25. 0.05 to 0.7. */
    dashCost: 0.34,
    /** Energy that comes back each second. 0.1 to 1. */
    dashRefill: 0.38,
    /** Turn for each pixel the mouse moves, in radians. 0.001 to 0.005. */
    lookSpeed: 0.0022,
  },

  /** The great white, the main enemy. Its body is about 5.8 m long. */
  shark: {
    /** Where it waits when a dive starts. Keep it well below and beyond the reef. */
    start: [-4.0, -14.5, -24.0] as Place,
    /** Speed on patrol. 1 to 6. */
    patrolSpeed: 2.9,
    /** Speed when it follows you. You swim about 4.8. 2 to 8. */
    huntSpeed: 4.2,
    /** Speed of the last rush, closer than rushDistance. 3 to 10. */
    rushSpeed: 5.6,
    rushDistance: 10,
    /** Speed when it swims off after a bite, and for how long it does. 2 to 8, 2 to 20. */
    retreatSpeed: 4.6,
    retreatSeconds: 6.5,
    /** How sharply it turns on patrol and on the hunt. Low is easy to dodge. 0.5 to 3, 0.8 to 4. */
    patrolTurn: 1.1,
    huntTurn: 1.9,
    /** How far away it notices you. 8 to 40. */
    sight: 24.0,
    /** How much farther it notices you in the middle of a dash. 0 to 25. */
    dashNoise: 9.0,
    /** How near its middle has to come for a bite. Its nose bites too. 1.5 to 5. */
    biteDistance: 2.55,
    /** Shortest time between two bites. 1 to 15. */
    bitePause: 4.0,
    /** Its patrol: how far it swings to each side, how deep it stays at least, and how much deeper it goes. */
    patrolWidth: 18.0,
    patrolDepth: 12.5,
    patrolDive: 9.5,
    /** The words after a bite. */
    biteText: 'GRAZED BY THE GREAT WHITE — RETREATING TO SHALLOWS',
    /** Its glow in bio-sense: the body and the outline. 0 to 3 each. */
    glow: [1.25, 0.10, 0.02] as Glow,
    glowEdge: [2.25, 0.42, 0.05] as Glow,
  },

  /** The five beacons you collect. Their places belong to the reef, see REMIX.md. */
  beacons: {
    /** The names in RECOVERED, from the shallows to the deepest one. */
    names: {
      b1: 'MOSSY REEF ARCH',
      b2: 'SUNKEN CANNON RIDGE',
      b3: 'SHIPWRECK HULL',
      b4: 'ANCHOR CHAIN DROP',
      b5: 'THE ABYSSAL SHELF',
    } as Record<string, string>,
    /** How near you have to swim. 0.8 to 5. */
    reach: 1.55,
    /** What each one is worth on the arcade. 100 to 10000. */
    points: 1000,
    /** The most you get on top for finding it quickly. Keep it at most a fifth of points. 0 to 2000. */
    quickPoints: 200,
    /** Seconds since the last beacon until nothing is left of that. 20 to 600. */
    quickSeconds: 120,
    /** Flashes each second. 0.2 to 3. */
    flashes: 0.55,
    /** The colour of the light a flash throws on the reef. */
    lightColor: 0xff381e,
    /** The counter at the top right says "0 / 5" and then this. */
    counterText: 'BEACONS',
    /** The word before the name of a beacon you just took. */
    foundText: 'RECOVERED',
  },

  /** The peaceful animals. */
  animals: {
    /** Fish in the sardine schools near the drop-off and in the deep. Phones get half. Even numbers, 200 to 5000 and 100 to 2000. */
    sardines: 3264,
    deepSardines: 970,
    /** How fast each school travels. 0.3 to 2. */
    sardineSpeed: 0.73,
    deepSardineSpeed: 0.91,
    /** Tint over the photo of the blue-green chromis and of the orange anthias. White leaves the photo as it is. */
    chromisColor: 0x92d9ff,
    anthiasColor: 0xf7e9ed,
    /** Speed of the blue whale. 0.5 to 4. */
    whaleSpeed: 1.59,
    /** How far the manta ray gets around its loop, in radians a second. 0.02 to 0.3. */
    mantaSpeed: 0.082,
    /** The same for the sea turtle. 0.03 to 0.4. */
    turtleSpeed: 0.139,
    /** How near you can come before the octopus changes colour. 0.5 to 4. */
    octopusShyness: 1.13,
    /** Sixteen glowing jellyfish along the drop-off. They are in the game, but hidden. */
    jellyfish: false,
  },

  /** Light on the reef and the animals. The colour of the water itself is in a shader, see REMIX.md. */
  light: {
    sunColor: 0xfff6df,
    /** 0.5 to 6. */
    sunStrength: 3.15,
    /** Soft light from above and from below. */
    skyColor: 0x81d8f5,
    floorColor: 0x263346,
    /** 0.2 to 2. */
    skyStrength: 0.76,
    /** Brightness of the picture near the surface, and how much more there is in the deep. 0.6 to 2.5, 0 to 1. */
    exposure: 1.32,
    deepExposure: 0.32,
  },

  /** The zones at the top left. */
  zones: {
    shelf: 'SUNLIT SHELF',
    /** Starts below this depth. */
    ledgeDepth: 10.5,
    ledge: 'DROP-OFF LEDGE',
    /** Starts below this depth. */
    abyssDepth: 18,
    abyss: 'THE ABYSS',
    /** In the abyss, when the shark is close. */
    abyssDanger: 'ABYSS · PREDATOR NEAR',
    /** The word after HIDDEN in the shallows, where the shark leaves you alone. */
    shallows: 'SHALLOW REEF',
  },

  sound: {
    /** Loudness of everything once the player turns the sound on. 0 to 1. */
    volume: 0.85,
    /** Loudness of the low drone and of the heartbeat when the shark is near. 0 to 0.6, 0 to 0.5. */
    dangerDrone: 0.28,
    heartbeat: 0.22,
    /** Shortest time between two whale calls. Up to 14 seconds come on top. 3 to 60. */
    whaleCallPause: 13.0,
  },
};
