"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { HeroBody } from "@/game/character/bodyModel";
import { CLIPS, type ClipName } from "@/game/character/actions";
import type { SuitId } from "@/shared/protocol";

/** A small turntable that loops the real third-person clip, the one other players see. */
export default function AnimPreview({ clip, suit }: { clip: ClipName; suit: SuitId }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      return;
    }
    renderer.setSize(el.clientWidth, el.clientHeight);
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, el.clientWidth / el.clientHeight, 0.1, 30);
    camera.position.set(2.7, 1.5, -3.9);
    camera.lookAt(0, 0.95, 0);
    const light = new THREE.DirectionalLight(0xffffff, 2.6);
    light.position.set(2, 4, -3);
    scene.add(light, new THREE.HemisphereLight(0xcfe0ff, 0x45382a, 1.4));
    const floor = new THREE.Mesh(new THREE.RingGeometry(0.2, 1.1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xf4a11d, transparent: true, opacity: 0.18 }));
    scene.add(floor);
    const hero = new HeroBody(suit);
    scene.add(hero.group);
    const length = CLIPS[clip].dur;
    let raf = 0, last = performance.now(), t = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      t += dt;
      // half speed, with a short rest between repeats
      const cycle = length * 2 + 0.8;
      const local = t % cycle;
      hero.action = { anim: clip, until: t + Math.max(0, length * 2 - local), length: length * 2 };
      if (local > length * 2) hero.action = { anim: "idle", until: t + 1, length: 1 };
      hero.animate(dt, "idle", t, 0);
      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, [clip, suit]);

  return <div className="anim-preview" ref={host} />;
}
