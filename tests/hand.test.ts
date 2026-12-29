import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { basisQuat, createSolution, MAX_FOREARM_TWIST, MAX_WRIST_BEND, solveArm } from "../src/game/character/armSolver";
import { buildHandGeometry, FOREARM_LEN, handBones } from "../src/game/character/handGeometry";
import { POSES } from "../src/game/character/handPoses";

for (const side of [1, -1] as const) {
  test(`hand mesh (side ${side}) is one watertight surface with valid skinning`, () => {
    const g = buildHandGeometry(side);
    const n = g.positions.length / 3;
    assert.ok(n > 8000, "enough geometric detail");
    // connected components via union-find
    const parent = Array.from({ length: n }, (_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    const edges = new Map<string, number>();
    for (let t = 0; t < g.indices.length; t += 3) {
      const tri = [g.indices[t], g.indices[t + 1], g.indices[t + 2]];
      for (let e = 0; e < 3; e++) {
        const a = tri[e], b = tri[(e + 1) % 3];
        parent[find(a)] = find(b);
        const k = a < b ? `${a}:${b}` : `${b}:${a}`;
        edges.set(k, (edges.get(k) ?? 0) + 1);
      }
    }
    const roots = new Set(g.indices.reduce<number[]>((l, i) => (l.push(find(i)), l), []));
    assert.equal(roots.size, 1, "no detached fingers or wrist");
    const open = [...edges.values()].filter((c) => c % 2 !== 0).length;
    assert.equal(open, 0, "no holes");
    const bones = handBones(side).length;
    const used = new Set<number>();
    for (let v = 0; v < n; v++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        const w = g.skinWeight[v * 4 + k];
        sum += w;
        assert.ok(g.skinIndex[v * 4 + k] < bones);
        if (w > 0.6) used.add(g.skinIndex[v * 4 + k]);
      }
      assert.ok(Math.abs(sum - 1) < 1e-4);
    }
    assert.equal(used.size, bones, "every bone (all finger joints) drives part of the mesh");
  });
}

test("fingers only share skin in the web space next to the knuckles", () => {
  const g = buildHandGeometry(1);
  for (let v = 0; v < g.positions.length / 3; v++) {
    const fingers = new Set<number>();
    let distal = false;
    for (let k = 0; k < 4; k++) {
      const b = g.skinIndex[v * 4 + k];
      if (b >= 4 && g.skinWeight[v * 4 + k] > 0.08) {
        fingers.add(Math.floor((b - 4) / 3));
        if ((b - 4) % 3 > 0) distal = true;
      }
    }
    if (fingers.size > 1) {
      assert.ok(!distal, "middle and end segments must be fully separate");
      assert.ok(g.positions[v * 3 + 2] > -0.11, "blending stays within 2 cm of the knuckles");
    }
  }
});

test("every pose keeps wrist bend and forearm twist within anatomical limits", () => {
  const sol = createSolution();
  const q = new THREE.Quaternion();
  for (const [name, p] of Object.entries(POSES)) {
    for (const side of [1, -1]) {
      const v = (a: number[]) => new THREE.Vector3(a[0] * side, a[1], a[2]);
      const wrist = v(p.wrist);
      basisQuat(v(p.dir).normalize(), v(p.up), q);
      solveArm(wrist, q, v(p.elbow), new THREE.Vector3(0.45 * side, 0.9, 0.1), sol);
      assert.ok(sol.bend <= MAX_WRIST_BEND + 1e-6, `${name} bend ${sol.bend}`);
      assert.ok(Math.abs(sol.twist) <= MAX_FOREARM_TWIST + 1e-6, `${name} twist`);
      // forward kinematics through the twist chain must reproduce the requested hand orientation
      const total = sol.rootQuat.clone().multiply(sol.twistA).multiply(sol.twistB).multiply(sol.hand);
      assert.ok(total.angleTo(q) < 1e-3, `${name} hand orientation`);
      const end = new THREE.Vector3(0, 0, -FOREARM_LEN).applyQuaternion(sol.rootQuat).add(sol.root);
      assert.ok(end.distanceTo(wrist) < 1e-6, `${name} wrist stays attached`);
    }
  }
});

test("random hand orientations never break the wrist", () => {
  const sol = createSolution();
  let seed = 1;
  const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let i = 0; i < 3000; i++) {
    const q = new THREE.Quaternion(r(), r(), r(), r()).normalize();
    solveArm(new THREE.Vector3(r(), r(), r()), q, new THREE.Vector3(r(), r(), r()), new THREE.Vector3(0, 1, 0), sol);
    assert.ok(sol.bend <= MAX_WRIST_BEND + 1e-6);
    const total = sol.rootQuat.clone().multiply(sol.twistA).multiply(sol.twistB).multiply(sol.hand);
    assert.ok(total.angleTo(q) < 2e-3);
  }
});
