// The climb: 24 stations, each defined by a generator class and a difficulty band
// (the solver-measured score from shared/solver.js#analyse). Calibrated against
// agent playtests so that each station is a step up from the one before.
export const LADDER = [
  { cls: 0, band: [1.5, 3.2] }, //  1  one object, one idea
  { cls: 0, band: [3.0, 5.0] }, //  2
  { cls: 1, band: [4.5, 6.5] }, //  3
  { cls: 1, band: [6.0, 8.0] }, //  4  two ideas chained
  { cls: 1, band: [7.5, 9.5] }, //  5
  { cls: 2, band: [9.0, 11.0] }, //  6
  { cls: 2, band: [10.5, 12.5] }, //  7  three rooms, scarce objects
  { cls: 2, band: [12.0, 14.0] }, //  8
  { cls: 2, band: [13.5, 15.5] }, //  9
  { cls: 3, band: [15.0, 17.0] }, // 10  veils and windows
  { cls: 3, band: [16.5, 18.5] }, // 11
  { cls: 3, band: [18.0, 20.0] }, // 12
  { cls: 3, band: [19.5, 21.5] }, // 13
  { cls: 4, band: [21.0, 23.0] }, // 14  long chains
  { cls: 4, band: [22.5, 24.5] }, // 15
  { cls: 4, band: [24.0, 26.0] }, // 16
  { cls: 4, band: [25.5, 27.5] }, // 17
  { cls: 4, band: [27.0, 29.5] }, // 18
  { cls: 5, band: [29.0, 31.5] }, // 19  summit
  { cls: 5, band: [31.0, 33.5] }, // 20
  { cls: 5, band: [33.0, 36.0] }, // 21
  { cls: 5, band: [35.5, 39.0] }, // 22
  { cls: 5, band: [38.0, 43.0] }, // 23
  { cls: 5, band: [41.0, 60.0] }, // 24
];
export const STATIONS = LADDER.length;
