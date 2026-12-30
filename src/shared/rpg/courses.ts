/** Traversal challenges: fly through the rings in order. Validated from server-side positions. */
export interface Course {
  id: string;
  limit: number;
  xp: number;
  rings: [number, number, number][];
}

export const RING_RADIUS = 9;

export const COURSES: Course[] = [
  { id: "avenue", limit: 25, xp: 120, rings: [[0, 45, -10], [0, 38, -90], [0, 50, -170], [0, 40, -250]] },
  { id: "crosstown", limit: 30, xp: 160, rings: [[90, 55, 90], [180, 45, 90], [270, 60, 90], [270, 45, 0], [270, 55, -90]] },
  { id: "park", limit: 30, xp: 140, rings: [[-90, 30, -250], [-130, 18, -360], [0, 45, -460], [120, 20, -540], [90, 35, -690]] },
];
