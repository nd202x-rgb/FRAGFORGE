"use client";

import { useEffect, useRef, useState } from "react";
import type * as Three from "three";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";

const POSTER_PAINT_DELAY_MS = 650;

interface ShowroomCar3DProps {
  paintColor: string;
  fallbackImage: string;
  fallbackAlt: string;
  scrollProgress: number;
}

export function ShowroomCar3D({ paintColor, fallbackImage, fallbackAlt, scrollProgress }: ShowroomCar3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const paintMaterialRef = useRef<Three.MeshPhysicalMaterial | null>(null);
  const targetPaintRef = useRef(paintColor);
  const scrollProgressRef = useRef(scrollProgress);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    targetPaintRef.current = paintColor;
  }, [paintColor]);

  useEffect(() => {
    scrollProgressRef.current = scrollProgress;
  }, [scrollProgress]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    let renderer: Three.WebGLRenderer | null = null;
    let controls: OrbitControls | null = null;
    let dracoLoader: DRACOLoader | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let visibilityObserver: IntersectionObserver | null = null;
    let scene: Three.Scene | null = null;
    let showroomVisible = true;
    let startupFrame = 0;
    let startupTimer = 0;

    const initialize = async () => {
      try {
        const [THREE, gltfModule, dracoModule, controlsModule, environmentModule] = await Promise.all([
          import("three"),
          import("three/examples/jsm/loaders/GLTFLoader.js"),
          import("three/examples/jsm/loaders/DRACOLoader.js"),
          import("three/examples/jsm/controls/OrbitControls.js"),
          import("three/examples/jsm/environments/RoomEnvironment.js"),
        ]);
        if (cancelled || !containerRef.current) return;

        scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(37, 16 / 8.5, 0.1, 100);
        camera.position.set(4.9, 1.55, -5.35);

        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
        renderer.setClearColor(0x000000, 0);
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.18;
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFShadowMap;
        containerRef.current.appendChild(renderer.domElement);

        const pmrem = new THREE.PMREMGenerator(renderer);
        const environment = pmrem.fromScene(new environmentModule.RoomEnvironment(), 0.04).texture;
        scene.environment = environment;

        controls = new controlsModule.OrbitControls(camera, renderer.domElement);
        renderer.domElement.style.touchAction = "pan-y";
        controls.enableDamping = true;
        controls.dampingFactor = 0.06;
        controls.enablePan = false;
        controls.enableZoom = false;
        controls.minPolarAngle = Math.PI * 0.31;
        controls.maxPolarAngle = Math.PI * 0.52;
        controls.target.set(0, 0.54, 0);
        controls.update();

        scene.add(new THREE.AmbientLight(0xffffff, 0.46));

        const keyLight = new THREE.DirectionalLight(0xffffff, 4.2);
        keyLight.position.set(-3.8, 5.6, 4.4);
        keyLight.castShadow = true;
        keyLight.shadow.mapSize.set(1536, 1536);
        keyLight.shadow.camera.near = 0.5;
        keyLight.shadow.camera.far = 15;
        keyLight.shadow.camera.left = -4;
        keyLight.shadow.camera.right = 4;
        keyLight.shadow.camera.top = 4;
        keyLight.shadow.camera.bottom = -4;
        scene.add(keyLight);

        const rimLight = new THREE.PointLight(0xff6e18, 24, 9, 1.7);
        rimLight.position.set(0, 0.65, -3.1);
        scene.add(rimLight);

        const coolFill = new THREE.PointLight(0xb8d7ff, 10, 8, 1.9);
        coolFill.position.set(3.5, 1.5, 2.7);
        scene.add(coolFill);

        const showpiece = new THREE.Group();
        scene.add(showpiece);
        let turntableRotation = 0;

        const platform = new THREE.Mesh(
          new THREE.CylinderGeometry(2.72, 2.72, 0.07, 128),
          new THREE.MeshStandardMaterial({ color: 0x08090b, metalness: 0.86, roughness: 0.28 }),
        );
        platform.position.y = -0.045;
        platform.receiveShadow = true;
        showpiece.add(platform);

        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(2.72, 0.014, 12, 180),
          new THREE.MeshStandardMaterial({
            color: 0xff6e18,
            emissive: 0xff5a0a,
            emissiveIntensity: 2.7,
            metalness: 0.4,
            roughness: 0.2,
          }),
        );
        ring.rotation.x = Math.PI / 2;
        ring.position.y = 0.002;
        showpiece.add(ring);

        const targetPaint = new THREE.Color(paintColor);
        dracoLoader = new dracoModule.DRACOLoader();
        dracoLoader.setDecoderPath("/draco/");
        const loader = new gltfModule.GLTFLoader();
        loader.setDRACOLoader(dracoLoader);

        loader.load(
          "/showroom/ferrari-458.glb",
          (gltf) => {
            if (cancelled || !scene) return;
            const carModel = (gltf.scene.children[0] ?? gltf.scene) as Three.Group;
            const paintMaterial = new THREE.MeshPhysicalMaterial({
              color: paintColor,
              metalness: 0.88,
              roughness: 0.24,
              clearcoat: 1,
              clearcoatRoughness: 0.035,
            });
            const detailMaterial = new THREE.MeshStandardMaterial({ color: 0xe8edf2, metalness: 0.92, roughness: 0.28 });
            const glassMaterial = new THREE.MeshPhysicalMaterial({
              color: 0x141c24,
              metalness: 0.18,
              roughness: 0.04,
              transmission: 0.62,
              transparent: true,
              opacity: 0.74,
            });

            const body = carModel.getObjectByName("body") as Three.Mesh | undefined;
            if (body) body.material = paintMaterial;
            for (const name of ["rim_fl", "rim_fr", "rim_rr", "rim_rl", "trim"]) {
              const part = carModel.getObjectByName(name) as Three.Mesh | undefined;
              if (part) part.material = detailMaterial;
            }
            const glass = carModel.getObjectByName("glass") as Three.Mesh | undefined;
            if (glass) glass.material = glassMaterial;

            carModel.traverse((object) => {
              const mesh = object as Three.Mesh;
              if (mesh.isMesh) {
                mesh.castShadow = true;
                mesh.receiveShadow = true;
              }
            });

            paintMaterialRef.current = paintMaterial;
            showpiece.add(carModel);

            let renderedFrames = 0;
            renderer?.setAnimationLoop(() => {
              if (!showroomVisible) return;

              const scroll = scrollProgressRef.current;
              targetPaint.set(targetPaintRef.current);
              paintMaterial.color.lerp(targetPaint, 0.075);

              turntableRotation += 0.0042;
              showpiece.rotation.y = turntableRotation + scroll * Math.PI * 1.35;
              showpiece.position.z = scroll * 1.15;
              showpiece.position.y = scroll * 0.04;
              const targetScale = 1 - scroll * 0.28;
              const easedScale = showpiece.scale.x + (targetScale - showpiece.scale.x) * 0.12;
              showpiece.scale.setScalar(easedScale);

              const targetFov = 37 + scroll * 8;
              if (Math.abs(camera.fov - targetFov) > 0.01) {
                camera.fov += (targetFov - camera.fov) * 0.12;
                camera.updateProjectionMatrix();
              }

              platform.rotation.y += 0.0014;
              ring.rotation.z += 0.0014;
              controls?.update();
              if (renderer && scene) {
                renderer.render(scene, camera);
                renderedFrames += 1;
                if (renderedFrames === 2) {
                  window.setTimeout(() => {
                    if (!cancelled) setStatus("ready");
                  }, 500);
                }
              }
            });
          },
          undefined,
          () => setStatus("error"),
        );

        const resize = () => {
          if (!containerRef.current || !renderer) return;
          const width = Math.max(1, containerRef.current.clientWidth);
          const height = Math.max(1, containerRef.current.clientHeight);
          camera.aspect = width / height;
          camera.updateProjectionMatrix();
          renderer.setSize(width, height, false);
        };
        visibilityObserver = new IntersectionObserver(([entry]) => {
          showroomVisible = entry?.isIntersecting ?? true;
        });
        visibilityObserver.observe(containerRef.current);

        resizeObserver = new ResizeObserver(resize);
        resizeObserver.observe(containerRef.current);
        resize();
      } catch {
        if (!cancelled) setStatus("error");
      }
    };

    startupFrame = window.requestAnimationFrame(() => {
      startupTimer = window.setTimeout(() => {
        void initialize();
      }, POSTER_PAINT_DELAY_MS);
    });

    return () => {
      cancelled = true;
      if (startupFrame) window.cancelAnimationFrame(startupFrame);
      if (startupTimer) window.clearTimeout(startupTimer);
      resizeObserver?.disconnect();
      visibilityObserver?.disconnect();
      controls?.dispose();
      dracoLoader?.dispose();
      renderer?.setAnimationLoop(null);
      if (scene) {
        scene.traverse((object) => {
          const mesh = object as Three.Mesh;
          if (mesh.isMesh) {
            mesh.geometry?.dispose();
            const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            for (const material of materials) material?.dispose();
          }
        });
      }
      renderer?.dispose();
      renderer?.domElement.remove();
      paintMaterialRef.current = null;
    };
    // The 3D scene is initialized once; paint changes are applied through paintMaterialRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="showroom-3d" aria-label="Interactive rotating 3D hypercar showroom model">
      <div ref={containerRef} className="showroom-3d-canvas" />
      {status !== "ready" && (
        // Keep the dimensional concept visible while the compressed interactive model downloads.
        // eslint-disable-next-line @next/next/no-img-element -- static placeholder/fallback for the WebGL showroom.
        <img
          src={status === "loading" ? "/showroom/showroom-poster.webp" : fallbackImage}
          alt={status === "loading" ? "Red concept hypercar on the Tessaro showroom turntable" : fallbackAlt}
          className="showroom-3d-fallback-image"
        />
      )}
      {status === "loading" && (
        <div className="showroom-3d-status">
          <span />
          Loading dimensional showroom
        </div>
      )}
      {status === "error" && (
        <div className="showroom-3d-status showroom-3d-error">3D unavailable — showing product photograph</div>
      )}
      <div className="showroom-3d-note">
        {status === "error" ? (
          "Static fallback shown because interactive rendering is unavailable"
        ) : (
          <>
            Interactive concept model · not product photography ·{" "}
            <a href="https://sketchfab.com/models/57bf6cc56931426e87494f554df1dab6" target="_blank" rel="noreferrer">
              Ferrari 458 Italia model by vicent091036, CC BY 4.0
            </a>
          </>
        )}
      </div>
    </div>
  );
}
