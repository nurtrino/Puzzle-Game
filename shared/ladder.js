// The climb: 24 stations, each defined by a generator class and a difficulty band
// (the solver-measured score from shared/solver.js#analyse). Calibrated against
// blind agent playtests so that each station is a step up from the one before.
export const LADDER = [
  { cls: 0, band: [1.5, 2.6] }, //  1  one object, one idea
  { cls: 0, band: [2.6, 3.8] }, //  2
  { cls: 1, band: [3.8, 5.2] }, //  3
  { cls: 1, band: [5.0, 6.4] }, //  4  two ideas chained
  { cls: 1, band: [6.2, 7.6] }, //  5
  { cls: 2, band: [7.4, 8.8] }, //  6  three rooms, scarce objects
  { cls: 2, band: [8.6, 10.0] }, //  7
  { cls: 2, band: [9.8, 11.2] }, //  8
  { cls: 2, band: [11.0, 12.4] }, //  9
  { cls: 3, band: [12.2, 13.6] }, // 10  veils and windows; light and weight together
  { cls: 3, band: [13.4, 14.8] }, // 11
  { cls: 3, band: [14.6, 16.0] }, // 12
  { cls: 3, band: [15.8, 17.2] }, // 13
  { cls: 4, band: [17.0, 18.4] }, // 14  long chains
  { cls: 4, band: [18.2, 19.6] }, // 15
  { cls: 4, band: [19.4, 20.8] }, // 16
  { cls: 4, band: [20.6, 22.0] }, // 17
  { cls: 4, band: [21.8, 23.2] }, // 18
  { cls: 5, band: [23.0, 24.5] }, // 19  summit
  { cls: 5, band: [24.3, 25.8] }, // 20
  { cls: 5, band: [25.6, 27.2] }, // 21
  { cls: 5, band: [27.0, 28.8] }, // 22
  { cls: 5, band: [28.6, 30.6] }, // 23
  { cls: 5, band: [30.4, 40.0] }, // 24
];
export const STATIONS = LADDER.length;
