import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import { fabric } from 'fabric';
import JSZip from 'jszip';

// ---- STATE ----
const interactableObjects = [];
let activeBoxMesh = null; // The box we are currently editing dimensions for

// ---- 2D CANVAS TEXTURE (Fabric.js for 6 faces) ----
const faceIndices = [0, 1, 2, 3, 4, 5];
const fabricCanvases = {};
const dynamicTextures = {};
const customMaterials = [];

let activeFaceIndex = 4; // Start with Front (4)

// Initialize the 6 fabrics and textures mapped to 6 materials
faceIndices.forEach(idx => {
    const fCanvas = new fabric.Canvas(`fabric-${idx}`, {
        backgroundColor: '#ffffff'
    });

    // Crank the internal resolution heavily for GLB Export high-fidelity (4K-level texturing)
    fCanvas.setDimensions({ width: 2048, height: 2048 }, { backstoreOnly: true });
    // Maintain the UI display scale uniformly
    fCanvas.setDimensions({ width: 256, height: 256 }, { cssOnly: true });

    fabricCanvases[idx] = fCanvas;

    const dynTex = new THREE.CanvasTexture(fCanvas.getElement());
    dynTex.colorSpace = THREE.SRGBColorSpace;
    dynTex.anisotropy = 16;
    dynamicTextures[idx] = dynTex;

    const updateTexture = () => {
        dynTex.needsUpdate = true;
    };

    // Update 3D texture when the 2D canvas renders
    fCanvas.on('after:render', updateTexture);

    // Stretch PNG edge to edge on double click
    fCanvas.on('mouse:dblclick', (e) => {
        if (e.target) {
            e.target.set({
                originX: 'center',
                originY: 'center',
                left: fCanvas.width / 2,
                top: fCanvas.height / 2,
                scaleX: fCanvas.width / e.target.width,
                scaleY: fCanvas.height / e.target.height
            });
            e.target.setCoords();
            fCanvas.renderAll();
            updateTexture();
        }
    });

    const faceNames = ['Right', 'Left', 'Top', 'Bottom', 'Front', 'Back'];
    const material = new THREE.MeshStandardMaterial({
        map: dynTex,
        roughness: 0.4,
        metalness: 0.1,
        name: `mat_${faceNames[idx]}`
    });
    customMaterials[idx] = material;
});

// UI Elements for Editor
const fabricUpload = document.getElementById('fabric-upload');
const fabricAddBtn = document.getElementById('fabric-add-btn');
const fabricDelBtn = document.getElementById('fabric-del-btn');
const fabricRotateBtn = document.getElementById('fabric-rotate-btn');
const faceBtns = document.querySelectorAll('.face-btn');

// Face Selector logic
faceBtns.forEach(btn => {
    btn.addEventListener('click', (e) => {
        faceBtns.forEach(b => b.classList.remove('active'));
        e.target.classList.add('active');
        activeFaceIndex = parseInt(e.target.getAttribute('data-face'));

        // Toggle displaying the correct canvas wrapper
        faceIndices.forEach(idx => {
            document.getElementById(`cw-${idx}`).style.display = (idx === activeFaceIndex) ? 'block' : 'none';
            // Recalculate dimensions for the canvas to avoid weird sizing scaling
            if (idx === activeFaceIndex) {
                fabricCanvases[idx].calcOffset();
                updateDimPanel();
            }
        });
    });
});

fabricAddBtn.addEventListener('click', () => {
    fabricUpload.click();
});

fabricUpload.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    fabric.Image.fromURL(url, (img) => {
        const canvas = fabricCanvases[activeFaceIndex];
        img.scaleToWidth(canvas.width * 0.8); // 80% coverage
        canvas.add(img);
        canvas.centerObject(img);
        canvas.setActiveObject(img);
        canvas.renderAll();
    });
    e.target.value = ''; // Reset
});

fabricRotateBtn.addEventListener('click', () => {
    const canvas = fabricCanvases[activeFaceIndex];
    const activeObjs = canvas.getActiveObjects();
    if (activeObjs.length > 0) {
        activeObjs.forEach((o) => {
            // Ensure it rotates securely around its center to avoid visual jumping when originally set to top-left
            if (o.originX !== 'center' || o.originY !== 'center') {
                const center = o.getCenterPoint();
                o.set({ originX: 'center', originY: 'center', left: center.x, top: center.y });
            }
            o.set('angle', (o.angle || 0) + 90);
            o.setCoords();
        });
        canvas.renderAll();
        dynamicTextures[activeFaceIndex].needsUpdate = true;
    }
});

fabricDelBtn.addEventListener('click', () => {
    const canvas = fabricCanvases[activeFaceIndex];
    const activeObjs = canvas.getActiveObjects();
    if (activeObjs.length > 0) {
        activeObjs.forEach((o) => canvas.remove(o));
        canvas.discardActiveObject();
        canvas.renderAll();
    }
});

// ---- IMAGE DIMENSION PANEL ----
const imgDimPanel = document.getElementById('img-dim-panel');
const imgDimW = document.getElementById('img-dim-w');
const imgDimH = document.getElementById('img-dim-h');
let activeImg = null; // persists across selection:cleared when inputs are focused

function getActiveImageObj() {
    const canvas = fabricCanvases[activeFaceIndex];
    const objs = canvas.getActiveObjects();
    if (objs.length === 1 && objs[0].type === 'image') return objs[0];
    return null;
}

function updateDimPanel() {
    const img = getActiveImageObj();
    if (img) {
        activeImg = img;
        imgDimW.value = Math.round(img.width * img.scaleX);
        imgDimH.value = Math.round(img.height * img.scaleY);
        imgDimPanel.style.display = 'block';
    }
}

function hideDimPanel() {
    activeImg = null;
    imgDimPanel.style.display = 'none';
}

faceIndices.forEach(idx => {
    fabricCanvases[idx].on('selection:created', updateDimPanel);
    fabricCanvases[idx].on('selection:updated', updateDimPanel);
    // Defer hide so click on inputs doesn't immediately collapse the panel
    fabricCanvases[idx].on('selection:cleared', () => {
        setTimeout(() => {
            if (document.activeElement !== imgDimW && document.activeElement !== imgDimH) {
                hideDimPanel();
            }
        }, 0);
    });
    fabricCanvases[idx].on('object:modified', updateDimPanel);
    fabricCanvases[idx].on('object:scaling', updateDimPanel);
});

imgDimW.addEventListener('input', () => {
    if (!activeImg) return;
    const val = parseInt(imgDimW.value) || 1;
    activeImg.scaleX = val / activeImg.width;
    activeImg.setCoords();
    fabricCanvases[activeFaceIndex].renderAll();
});

imgDimH.addEventListener('input', () => {
    if (!activeImg) return;
    const val = parseInt(imgDimH.value) || 1;
    activeImg.scaleY = val / activeImg.height;
    activeImg.setCoords();
    fabricCanvases[activeFaceIndex].renderAll();
});

// Prevent scroll-to-change on number inputs — wheel must reach the 3D camera controls
imgDimW.addEventListener('wheel', e => e.preventDefault(), { passive: false });
imgDimH.addEventListener('wheel', e => e.preventDefault(), { passive: false });

// Hide panel when input loses focus and nothing is selected on canvas
imgDimW.addEventListener('blur', () => { if (!getActiveImageObj()) hideDimPanel(); });
imgDimH.addEventListener('blur', () => { if (!getActiveImageObj()) hideDimPanel(); });


// ---- CANVAS & SCENE SETUP ----
const canvas = document.getElementById('webgl-canvas');
const scene = new THREE.Scene();
scene.background = new THREE.Color('#0f172a');
scene.environmentIntensity = 0.75;

const camera = new THREE.PerspectiveCamera(35, window.innerWidth / window.innerHeight, 0.1, 1000);
camera.position.set(0, 2, 5);

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

const transformControl = new TransformControls(camera, renderer.domElement);
transformControl.addEventListener('dragging-changed', (event) => {
    controls.enabled = !event.value;
});
scene.add(transformControl);

// Lighting 
const ambientLight = new THREE.AmbientLight(0xffffff, 0.85);
scene.add(ambientLight);

const dirLight = new THREE.DirectionalLight(0xffffff, 1.2);
dirLight.position.set(5, 10, 5);
dirLight.castShadow = true;
scene.add(dirLight);

const dirLightBack = new THREE.DirectionalLight(0xaabbff, 0.8);
dirLightBack.position.set(-5, 5, -5);
scene.add(dirLightBack);

const gridHelper = new THREE.GridHelper(20, 20, 0x444444, 0x222222);
scene.add(gridHelper);

// ---- RENDER LOOP ----
function animate() {
    requestAnimationFrame(animate);
    controls.update();
    renderer.render(scene, camera);
}
animate();

window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
});

function fitCameraToObject(object, coverFraction = 0.85) {
    const box = new THREE.Box3().setFromObject(object);
    const center = box.getCenter(new THREE.Vector3());
    const sphere = new THREE.Sphere();
    box.getBoundingSphere(sphere);

    const fovY = camera.fov * (Math.PI / 180);
    const tanFovY = Math.tan(fovY / 2);
    const tanFovX = tanFovY * camera.aspect;
    const distance = sphere.radius / (coverFraction * Math.min(tanFovY, tanFovX));

    // Preserve current viewing direction, adjust distance
    const dir = camera.position.clone().sub(controls.target).normalize();
    camera.position.copy(center).addScaledVector(dir, distance);
    controls.target.copy(center);

    camera.near = Math.max(0.01, distance / 100);
    camera.far = distance * 100;
    camera.updateProjectionMatrix();
    controls.update();
}

// ---- UI LOGIC ----
const addBoxBtn = document.getElementById('add-box-btn');
const boxDimensionsPanel = document.getElementById('box-dimensions');
const boxW = document.getElementById('box-w');
const boxH = document.getElementById('box-h');
const boxD = document.getElementById('box-d');
const modelUpload = document.getElementById('model-upload');

addBoxBtn.addEventListener('click', () => {
    const geometry = new THREE.BoxGeometry(parseFloat(boxW.value), parseFloat(boxH.value), parseFloat(boxD.value));

    // Provide the 6 independent materials array natively!
    const box = new THREE.Mesh(geometry, customMaterials);
    box.castShadow = true;
    box.receiveShadow = true;
    box.position.y = parseFloat(boxH.value) / 2;

    // Clean up old active box
    if (activeBoxMesh) {
        if (activeBoxMesh.geometry) activeBoxMesh.geometry.dispose();
        scene.remove(activeBoxMesh);
    }

    scene.add(box);
    activeBoxMesh = box;

    if (transformActive) transformControl.attach(activeBoxMesh);

    boxDimensionsPanel.classList.remove('hidden');
    fitCameraToObject(box);
});

function updateGeometry() {
    if (!activeBoxMesh || !activeBoxMesh.geometry) return;
    const w = parseFloat(boxW.value) || 1;
    const h = parseFloat(boxH.value) || 1;
    const d = parseFloat(boxD.value) || 1;

    activeBoxMesh.geometry.dispose();
    activeBoxMesh.geometry = new THREE.BoxGeometry(w, h, d);
}

boxW.addEventListener('input', updateGeometry);
boxH.addEventListener('input', updateGeometry);
boxD.addEventListener('input', updateGeometry);

// TOGGLE TRANSFORM & EXPORT GLB
const toggleTransformBtn = document.getElementById('toggle-transform-btn');
const exportGLBBtn = document.getElementById('export-glb-btn');
const exportOBJBtn = document.getElementById('export-obj-btn');
let transformActive = false;

toggleTransformBtn.addEventListener('click', () => {
    if (!activeBoxMesh) return;
    transformActive = !transformActive;
    if (transformActive) {
        transformControl.attach(activeBoxMesh);
    } else {
        transformControl.detach();
    }
});

exportGLBBtn.addEventListener('click', () => {
    if (!activeBoxMesh) return alert("No custom model or box created!");

    // Temporarily detach transform control so it does not export with the model!
    if (transformActive) transformControl.detach();

    const exporter = new GLTFExporter();
    exporter.parse(activeBoxMesh, (result) => {
        if (result instanceof ArrayBuffer) {
            saveObj(new Blob([result], { type: 'application/octet-stream' }), 'custom_model.glb');
        } else {
            const output = JSON.stringify(result, null, 2);
            saveObj(new Blob([output], { type: 'text/plain' }), 'custom_model.gltf');
        }
        // Reattach transform control
        if (transformActive) transformControl.attach(activeBoxMesh);
    }, (err) => {
        alert("Export Error: " + err);
    }, { binary: true });
});

exportOBJBtn.addEventListener('click', async () => {
    if (!activeBoxMesh) return alert("No model to export!");
    if (transformActive) transformControl.detach();

    const exporter = new OBJExporter();
    let objOutput = exporter.parse(activeBoxMesh);
    objOutput = 'mtllib materials.mtl\n' + objOutput;

    let mtlOutput = '';
    const zip = new JSZip();
    const faceNames = ['Right', 'Left', 'Top', 'Bottom', 'Front', 'Back'];

    for (let i = 0; i < 6; i++) {
        const matName = `mat_${faceNames[i]}`;
        const texName = `texture_${faceNames[i]}.png`;

        mtlOutput += `newmtl ${matName}\n`;
        mtlOutput += `Ka 1.000000 1.000000 1.000000\n`;
        mtlOutput += `Kd 1.000000 1.000000 1.000000\n`;
        mtlOutput += `Ks 0.000000 0.000000 0.000000\n`;
        mtlOutput += `map_Kd ${texName}\n\n`;

        const dataUrl = fabricCanvases[i].toDataURL({ format: 'png', quality: 1.0 });
        const base64Data = dataUrl.replace(/^data:image\/png;base64,/, "");
        zip.file(texName, base64Data, { base64: true });
    }

    zip.file('model.obj', objOutput);
    zip.file('materials.mtl', mtlOutput);

    const content = await zip.generateAsync({ type: 'blob' });
    saveObj(content, 'model_export.zip');

    if (transformActive) transformControl.attach(activeBoxMesh);
});

function saveObj(blob, filename) {
    const link = document.createElement('a');
    link.style.display = 'none';
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}


// UPLOAD CUSTOM MODELS (.glb, .obj)
modelUpload.addEventListener('change', async (event) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;

    const urlMap = {};
    let mainFile = null;
    let fileType = '';

    for (const file of files) {
        const url = URL.createObjectURL(file);
        urlMap[file.name] = url;

        if (file.name.endsWith('.glb') || file.name.endsWith('.gltf')) {
            mainFile = { name: file.name, url };
            fileType = 'gltf';
        } else if (file.name.endsWith('.obj')) {
            mainFile = { name: file.name, url };
            fileType = 'obj';
        }
    }

    if (!mainFile) return alert("Please include a .glb, .gltf, or .obj file!");

    if (fileType === 'gltf') {
        const loader = new GLTFLoader();
        loader.load(mainFile.url, (gltf) => {
            const model = gltf.scene;
            model.traverse((child) => {
                if (child.isMesh) {
                    child.castShadow = true;
                    child.receiveShadow = true;
                    // Note: Array mapping works flawlessly for boxes, but arbitrary geometry
                    // typically uses material index 0. This gives external models the Front texture.
                    child.material = customMaterials[4];
                }
            });

            if (activeBoxMesh) scene.remove(activeBoxMesh);
            scene.add(model);
            activeBoxMesh = model;
            if (transformActive) transformControl.attach(activeBoxMesh);
            fitCameraToObject(model);
        });
    } else if (fileType === 'obj') {
        const mtlFileName = Array.from(files).find(f => f.name.endsWith('.mtl'))?.name;
        const objLoader = new OBJLoader();

        if (mtlFileName) {
            const mtlLoader = new MTLLoader();
            mtlLoader.load(urlMap[mtlFileName], (materials) => {
                materials.preload();
                objLoader.setMaterials(materials);
                objLoader.load(mainFile.url, (obj) => {
                    setupObj(obj);
                });
            });
        } else {
            objLoader.load(mainFile.url, (obj) => {
                setupObj(obj);
            });
        }
    }
});

function setupObj(obj) {
    obj.traverse((child) => {
        if (child.isMesh) {
            child.castShadow = true;
            child.receiveShadow = true;
            child.material = customMaterials[4];
        }
    });

    if (activeBoxMesh) scene.remove(activeBoxMesh);
    scene.add(obj);
    activeBoxMesh = obj;
    if (transformActive) transformControl.attach(activeBoxMesh);
    fitCameraToObject(obj);
}
