# TAS (not ported for editor yet)

## Keybinds
f: step frame

v: step frame count (warns at 100000 and above for hopefully obvious reasons)

q: set fps

i: save state

o: load state

p: pause/unpause

ctrl+p: switch between record and playback (useful for loading saves to play them back instead)

t: time speed (halts when too many steps happen)

e: exports inputs (ctrl+e for video export)

g: sets ghost iteration count

y: calculates the fps needed to get to a certain y value in a certain amount of steps

x: calculates the fps needed to get to a certain x value in a single subframe assuming |dx|<1 (I actually had to calculate this myself this time)

0-9: sets save state

m: Add a message visible in the video.

Semicolon: Change menu between logs and input save manager.

## AI Disclosure
AI **WAS** used in the making of some features. Primarily video exporting and representing the calculation for the y value. AI was used in no other feature additions as of this version.

# just a platformer (original readme)

An attempt from me to create a platformer.

## Play It

- [Main Game](https://thetastypi.github.io/just-a-platformer/index.html)
- [On CoolMathGames](https://www.coolmathgames.com/0-just-a-platformer)
- [Level Editor](https://thetastypi.github.io/just-a-platformer/levelEditor/index.html)

## Credits

### Code Contributors

- [TheTastyPi](https://thetastypi.github.io/)
- [aShorterName](https://github.com/aShorterName)
- [Yhvr](https://yhvr.me/)

### Libraries

- The options menu uses [Vue.JS](https://vuejs.org/).
- The level editor uses [flua](https://github.com/fiatjaf/flua) for advanced scripting, which uses [Fengari](https://fengari.io/).
- The level editor also uses [Monaco](https://github.com/Microsoft/monaco-editor) for the code editor and [lz-string](https://github.com/pieroxy/lz-string/) to compress code in saves.
