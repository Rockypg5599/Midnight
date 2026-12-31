import * as THREE from 'three';

const MAX_PIXEL_RATIO = 1.2;
const FRAME_INTERVAL = 1000 / 36;
const STAR_COUNT = 180;
const MOBILE_STAR_COUNT = 84;
const BURST_COUNT = 72;
const NAVY = 0x07111e;

/**
 * Create the animated Midnight centerpiece on an existing canvas.
 * The returned disposer releases renderer resources and every listener/observer
 * created by this scene.
 */
export function createMidnightScene(canvas) {
  if (!canvas || typeof canvas.getContext !== 'function') {
    throw new Error('Unable to create the Midnight scene: a canvas element is required.');
  }

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: (window.devicePixelRatio || 1) <= 1.2,
      alpha: false,
      powerPreference: 'high-performance'
    });
  } catch (cause) {
    const error = new Error('Unable to create the Midnight scene: WebGL could not be initialized.');
    error.cause = cause;
    throw error;
  }

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = false;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(NAVY);
  scene.fog = new THREE.FogExp2(NAVY, 0.035);

  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 40);
  camera.position.set(0, 0, 7.8);
  camera.lookAt(0, 0, 0);

  const hemisphere = new THREE.HemisphereLight(0x9bbbd2, 0x101523, 1.05);
  scene.add(hemisphere);

  const coolFill = new THREE.DirectionalLight(0x7fa5c5, 1.1);
  coolFill.position.set(-3.8, 4.5, 5.5);
  scene.add(coolFill);

  const warmLight = new THREE.PointLight(0xffbd78, 22, 8, 2);
  warmLight.position.set(-0.45, 0.15, 2.7);
  scene.add(warmLight);

  const centerpiece = new THREE.Group();
  scene.add(centerpiece);

  const gold = new THREE.MeshStandardMaterial({
    color: 0x9d8050,
    metalness: 0.82,
    roughness: 0.29,
    emissive: 0x2b1c0a,
    emissiveIntensity: 0.25
  });
  const paleGold = new THREE.MeshStandardMaterial({
    color: 0xd0b477,
    metalness: 0.72,
    roughness: 0.24,
    emissive: 0x735127,
    emissiveIntensity: 0.65
  });
  const luminous = new THREE.MeshStandardMaterial({
    color: 0x8bc5de,
    metalness: 0.45,
    roughness: 0.22,
    emissive: 0x4c9ab7,
    emissiveIntensity: 0.9
  });
  const dialMaterial = new THREE.MeshStandardMaterial({
    color: 0x101d2b,
    metalness: 0.34,
    roughness: 0.38,
    transparent: true,
    opacity: 0.84
  });

  const dial = new THREE.Mesh(new THREE.CircleGeometry(1.63, 64), dialMaterial);
  dial.position.z = -0.11;
  centerpiece.add(dial);

  const faceRing = new THREE.Mesh(new THREE.TorusGeometry(1.7, 0.032, 10, 96), gold);
  centerpiece.add(faceRing);
  const innerRing = new THREE.Mesh(new THREE.TorusGeometry(1.29, 0.013, 8, 88), luminous);
  innerRing.position.z = 0.015;
  centerpiece.add(innerRing);

  const orbit = new THREE.Group();
  orbit.rotation.set(0.78, -0.48, 0.1);
  centerpiece.add(orbit);
  const outerRing = new THREE.Mesh(new THREE.TorusGeometry(2.17, 0.019, 8, 112), gold);
  orbit.add(outerRing);
  const orbitAccent = new THREE.Mesh(new THREE.TorusGeometry(2.28, 0.006, 6, 112), paleGold);
  orbitAccent.rotation.set(0.03, 0.04, 0);
  orbit.add(orbitAccent);

  // One instanced draw call for all 60 restrained hour/minute markers.
  const markerGeometry = new THREE.BoxGeometry(0.025, 0.105, 0.035);
  const markers = new THREE.InstancedMesh(markerGeometry, paleGold, 60);
  const markerPosition = new THREE.Vector3();
  const markerRotation = new THREE.Quaternion();
  const markerScale = new THREE.Vector3();
  const markerMatrix = new THREE.Matrix4();
  for (let i = 0; i < 60; i += 1) {
    const angle = (i / 60) * Math.PI * 2;
    markerPosition.set(Math.cos(angle) * 1.49, Math.sin(angle) * 1.49, 0.015);
    markerRotation.setFromAxisAngle(new THREE.Vector3(0, 0, 1), angle - Math.PI / 2);
    const isHour = i % 5 === 0;
    markerScale.set(isHour ? 1.35 : 0.68, isHour ? 1.45 : 0.72, 1);
    markerMatrix.compose(markerPosition, markerRotation, markerScale);
    markers.setMatrixAt(i, markerMatrix);
  }
  markers.instanceMatrix.needsUpdate = true;
  centerpiece.add(markers);

  const hands = new THREE.Group();
  hands.position.z = 0.065;
  centerpiece.add(hands);
  const minutePivot = new THREE.Group();
  const minuteHand = new THREE.Mesh(new THREE.BoxGeometry(0.045, 1.23, 0.055), paleGold);
  minuteHand.position.y = 0.52;
  minutePivot.add(minuteHand);
  hands.add(minutePivot);

  const hourPivot = new THREE.Group();
  const hourHand = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.91, 0.07), gold);
  hourHand.position.y = 0.36;
  hourPivot.add(hourHand);
  hands.add(hourPivot);

  const hub = new THREE.Mesh(new THREE.SphereGeometry(0.105, 20, 14), luminous);
  hub.position.z = 0.13;
  centerpiece.add(hub);

  const orbitingJewel = new THREE.Mesh(new THREE.SphereGeometry(0.075, 16, 12), luminous);
  orbitingJewel.position.z = 0.025;
  orbit.add(orbitingJewel);

  // Seeded star dust makes the initial composition stable and avoids randomness
  // changing between renders. The draw count is lowered on small/low-end devices.
  let seed = 0x51f15e;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const starPositions = new Float32Array(STAR_COUNT * 3);
  const starColors = new Float32Array(STAR_COUNT * 3);
  for (let i = 0; i < STAR_COUNT; i += 1) {
    const a = random() * Math.PI * 2;
    const radius = 2.55 + random() * 2.15;
    starPositions[i * 3] = Math.cos(a) * radius;
    starPositions[i * 3 + 1] = Math.sin(a) * radius * 0.74;
    starPositions[i * 3 + 2] = -1.65 + random() * 3.1;
    const warm = random() > 0.76;
    starColors[i * 3] = warm ? 0.95 : 0.62;
    starColors[i * 3 + 1] = warm ? 0.72 : 0.79;
    starColors[i * 3 + 2] = warm ? 0.43 : 0.92;
  }
  const starGeometry = new THREE.BufferGeometry();
  starGeometry.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
  starGeometry.setAttribute('color', new THREE.BufferAttribute(starColors, 3));
  const starMaterial = new THREE.PointsMaterial({
    size: 0.026,
    sizeAttenuation: true,
    vertexColors: true,
    transparent: true,
    opacity: 0.76,
    depthWrite: false
  });
  const stars = new THREE.Points(starGeometry, starMaterial);
  scene.add(stars);

  const burstPositions = new Float32Array(BURST_COUNT * 3);
  const burstDirections = new Float32Array(BURST_COUNT * 3);
  for (let i = 0; i < BURST_COUNT; i += 1) {
    const z = random() * 2 - 1;
    const theta = random() * Math.PI * 2;
    const planar = Math.sqrt(1 - z * z);
    burstDirections[i * 3] = planar * Math.cos(theta);
    burstDirections[i * 3 + 1] = planar * Math.sin(theta);
    burstDirections[i * 3 + 2] = z;
  }
  const burstGeometry = new THREE.BufferGeometry();
  burstGeometry.setAttribute('position', new THREE.BufferAttribute(burstPositions, 3));
  burstGeometry.setDrawRange(0, 0);
  const burstMaterial = new THREE.PointsMaterial({
    color: 0xe8bd73,
    size: 0.052,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0,
    depthWrite: false
  });
  const burst = new THREE.Points(burstGeometry, burstMaterial);
  centerpiece.add(burst);

  let disposed = false;
  let frameHandle = 0;
  let lastFrame = 0;
  let elapsed = 0;
  let burstStarted = -Infinity;
  let warmTarget = 0;
  let warmAmount = 0;
  let motionEnabled = !isReducedMotion();
  let sceneActive = true;

  function isReducedMotion() {
    return document.body?.classList.contains('reduce-motion') ||
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  }

  function isSmallOrLowEnd() {
    const narrow = window.innerWidth < 700 || window.matchMedia?.('(pointer: coarse)').matches;
    const memoryConstrained = typeof navigator.deviceMemory === 'number' && navigator.deviceMemory <= 4;
    const cpuConstrained = typeof navigator.hardwareConcurrency === 'number' && navigator.hardwareConcurrency <= 4;
    return Boolean(narrow || memoryConstrained || cpuConstrained);
  }

  function resize() {
    if (disposed) return;
    const width = Math.max(1, canvas.clientWidth || window.innerWidth || 1);
    const height = Math.max(1, canvas.clientHeight || window.innerHeight || 1);
    const lowEnd = isSmallOrLowEnd();
    const deviceRatio = window.devicePixelRatio || 1;
    const pixelRatio = Math.min(deviceRatio, lowEnd ? 0.85 : MAX_PIXEL_RATIO);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
    starGeometry.setDrawRange(0, lowEnd ? MOBILE_STAR_COUNT : STAR_COUNT);
    if (!motionEnabled || document.hidden) renderer.render(scene, camera);
  }

  function renderFrame(now) {
    if (disposed || !motionEnabled || !sceneActive || document.hidden) return;
    frameHandle = window.requestAnimationFrame(renderFrame);
    if (lastFrame && now - lastFrame < FRAME_INTERVAL) return;
    const delta = lastFrame ? Math.min((now - lastFrame) / 1000, 0.08) : 0;
    lastFrame = now;
    elapsed += delta;

    centerpiece.rotation.z = Math.sin(elapsed * 0.13) * 0.018;
    orbit.rotation.z = 0.1 + elapsed * 0.045;
    minutePivot.rotation.z = -elapsed * 0.055;
    hourPivot.rotation.z = -elapsed * 0.0068;
    orbitingJewel.position.set(Math.cos(elapsed * 0.24) * 2.17, Math.sin(elapsed * 0.24) * 2.17, 0.025);
    camera.position.x = Math.sin(elapsed * 0.12) * 0.075;
    camera.position.y = Math.cos(elapsed * 0.095) * 0.045;
    camera.lookAt(0, 0, 0);

    warmAmount += (warmTarget - warmAmount) * Math.min(1, delta * 0.8);
    const pulseAge = elapsed - burstStarted;
    const pulse = pulseAge >= 0 && pulseAge < 1.15 ? Math.sin((pulseAge / 1.15) * Math.PI) : 0;
    warmLight.intensity = 22 + warmAmount * 11 + pulse * 18;
    luminous.emissiveIntensity = 0.9 + pulse * 0.65;
    paleGold.emissiveIntensity = 0.65 + pulse * 0.2;

    if (pulseAge >= 0 && pulseAge < 1.15) {
      const progress = pulseAge / 1.15;
      const radius = 0.18 + progress * 1.7;
      for (let i = 0; i < BURST_COUNT; i += 1) {
        const offset = i * 3;
        burstPositions[offset] = burstDirections[offset] * radius;
        burstPositions[offset + 1] = burstDirections[offset + 1] * radius;
        burstPositions[offset + 2] = 0.14 + burstDirections[offset + 2] * radius * 0.72;
      }
      burstGeometry.attributes.position.needsUpdate = true;
      burstGeometry.setDrawRange(0, BURST_COUNT);
      burstMaterial.opacity = (1 - progress) * 0.82;
    } else {
      burstGeometry.setDrawRange(0, 0);
      burstMaterial.opacity = 0;
    }

    stars.rotation.z = Math.sin(elapsed * 0.04) * 0.012;
    renderer.render(scene, camera);
  }

  function startAnimation() {
    if (disposed || !motionEnabled || !sceneActive || document.hidden || frameHandle) return;
    lastFrame = 0;
    frameHandle = window.requestAnimationFrame(renderFrame);
  }

  function stopAnimation() {
    if (frameHandle) window.cancelAnimationFrame(frameHandle);
    frameHandle = 0;
    lastFrame = 0;
  }

  function updateMotionPreference() {
    const next = !isReducedMotion();
    if (next === motionEnabled) return;
    motionEnabled = next;
    if (motionEnabled) {
      startAnimation();
    } else {
      stopAnimation();
      burstGeometry.setDrawRange(0, 0);
      burstMaterial.opacity = 0;
      renderer.render(scene, camera);
    }
  }

  function onCountdown(event) {
    const detail = event.detail || {};
    if (typeof detail.nearMidnight === 'boolean') {
      warmTarget = detail.nearMidnight ? 1 : 0;
      return;
    }
    let remainingMs;
    if (typeof detail.remainingMs === 'number') remainingMs = detail.remainingMs;
    else if (typeof detail.millisecondsRemaining === 'number') remainingMs = detail.millisecondsRemaining;
    else if (typeof detail.secondsRemaining === 'number') remainingMs = detail.secondsRemaining * 1000;
    else if (typeof detail.remaining === 'number') remainingMs = detail.remaining;
    if (Number.isFinite(remainingMs)) {
      warmTarget = THREE.MathUtils.clamp(1 - remainingMs / (30 * 60 * 1000), 0, 1);
      return;
    }
    const now = detail.now instanceof Date ? detail.now : new Date();
    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    const minutesToMidnight = (midnight.getTime() - now.getTime()) / 60000;
    warmTarget = THREE.MathUtils.clamp(1 - minutesToMidnight / 30, 0, 1);
  }

  function onCelebration() {
    if (!motionEnabled || document.hidden) return;
    burstStarted = elapsed;
  }

  function onVisibilityChange() {
    if (document.hidden) {
      stopAnimation();
    } else if (motionEnabled && sceneActive) {
      startAnimation();
    } else {
      renderer.render(scene, camera);
    }
  }

  function onSceneActive(event) {
    sceneActive = event.detail?.active !== false;
    if (!sceneActive) {
      stopAnimation();
    } else if (motionEnabled && !document.hidden) {
      startAnimation();
    }
  }

  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
  const mediaQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const onMediaChange = () => updateMotionPreference();
  const motionObserver = typeof MutationObserver === 'function' && document.body
    ? new MutationObserver(updateMotionPreference)
    : null;

  window.addEventListener('resize', resize, { passive: true });
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('midnight:countdown', onCountdown);
  window.addEventListener('midnight:celebration', onCelebration);
  window.addEventListener('midnight:scene-active', onSceneActive);
  mediaQuery?.addEventListener?.('change', onMediaChange);
  motionObserver?.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  resizeObserver?.observe(canvas);

  resize();
  renderer.render(scene, camera);
  startAnimation();

  function dispose() {
    if (disposed) return;
    disposed = true;
    stopAnimation();
    window.removeEventListener('resize', resize);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('midnight:countdown', onCountdown);
    window.removeEventListener('midnight:celebration', onCelebration);
    window.removeEventListener('midnight:scene-active', onSceneActive);
    mediaQuery?.removeEventListener?.('change', onMediaChange);
    resizeObserver?.disconnect();
    motionObserver?.disconnect();

    const disposedGeometries = new Set();
    const disposedMaterials = new Set();
    scene.traverse((object) => {
      if (object.geometry && !disposedGeometries.has(object.geometry)) {
        disposedGeometries.add(object.geometry);
        object.geometry.dispose();
      }
      if (object.material) {
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) {
          if (disposedMaterials.has(material)) continue;
          disposedMaterials.add(material);
          material.dispose();
        }
      }
    });
    renderer.dispose();
  }

  return { dispose };
}
