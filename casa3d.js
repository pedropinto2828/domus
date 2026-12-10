// =====================================================================
// Ninho · Casa 3D no ecrã inicial
// ---------------------------------------------------------------------
// A casa é desenhada só com HTML e CSS 3D (sem bibliotecas), por isso
// funciona sem Internet, também ligada à ESP32 na rede de casa.
// Cada parede, chão e móvel é um <div> posto no espaço com transform.
// Coordenadas em px: x vai da esquerda para a direita (0 a 600),
// y de trás para a frente (0 a 400) e z do chão para cima.
// =====================================================================

const N3 = {
    W: 600, D: 400, H: 118,           // tamanho da casa
    view: "exterior",                 // exterior · interior · planta
    rx: 58, rz: -34, zoom: 1,         // ângulo da câmara
    selected: null,                   // equipamento ou divisão aberta no cartão
    built: false
};

// As seis divisões da maquete (x, y, largura, profundidade) e a luz de cada uma
const N3_ROOMS = [
    { id: "quarto1", name: "Quarto 1", light: "light3", x: 0, y: 0, w: 200, d: 190, floor: "#e9d8c4" },
    { id: "quarto2", name: "Quarto 2", light: "light4", x: 200, y: 0, w: 200, d: 190, floor: "#e4d5c8" },
    { id: "wc", name: "Casa de banho", light: "light5", x: 400, y: 0, w: 200, d: 190, floor: "#dfe7ea" },
    { id: "sala", name: "Sala", light: "light1", x: 0, y: 190, w: 240, d: 210, floor: "#ead9c2" },
    { id: "cozinha", name: "Cozinha", light: "light2", x: 240, y: 190, w: 180, d: 210, floor: "#e3e3dc" },
    { id: "hall", name: "Hall e garagem", light: "light6", x: 420, y: 190, w: 180, d: 210, floor: "#dadcd8" }
];

// Equipamentos e sensores: em que divisão estão e onde fica o botão (x, y, z)
const N3_DEVICES = {
    window1: { room: "sala", kind: "window", at: [95, 400, 74] },
    window2: { room: "quarto1", kind: "window", at: [0, 95, 74] },
    gate: { room: "hall", kind: "gate", at: [510, 400, 92] },
    fan: { room: "sala", kind: "switch", at: [190, 250, 70] },
    faucet: { room: "cozinha", kind: "faucet", at: [395, 220, 58] },
    light1: { room: "sala", kind: "light", at: [110, 300, 104] },
    light2: { room: "cozinha", kind: "light", at: [330, 300, 104] },
    light3: { room: "quarto1", kind: "light", at: [100, 95, 104] },
    light4: { room: "quarto2", kind: "light", at: [300, 95, 104] },
    light5: { room: "wc", kind: "light", at: [500, 95, 104] },
    light6: { room: "hall", kind: "light", at: [510, 300, 104] },
    gas: { room: "cozinha", kind: "sensor", at: [262, 212, 96] },
    motion: { room: "hall", kind: "sensor", at: [588, 205, 98] },
    climate: { room: "sala", kind: "sensor", at: [16, 330, 80] },
    rain: { room: null, kind: "sensor", at: [628, 430, 96] },
    water: { room: null, kind: "sensor", at: [660, 300, 86] },
    screen: { room: "hall", kind: "sensor", at: [440, 392, 76] }
};

const N3_SENSOR_NAMES = {
    gas: "Detetor de gás (MQ-2)", motion: "Sensor de movimento (PIR)", climate: "Temperatura e humidade (DHT22)",
    rain: "Sensor de chuva", water: "Depósito de água", screen: "Ecrã à entrada (LCD)"
};

const n3 = (id) => document.getElementById(id);
const n3State = () => (connectionMode === "esp32" ? currentState : (currentState || demoState));

// ---------------------------------------------------------------------
// Peças de construção
// ---------------------------------------------------------------------

// Um plano no espaço. rx = 90 põe-no de pé; rz = 90 roda-o para correr ao longo de y.
function n3Face(parent, { x = 0, y = 0, z = 0, w, h, rx = 0, rz = 0, cls = "", color, data }) {
    const el = document.createElement("div");
    el.className = `n3-face ${cls}`;
    el.style.width = `${w}px`;
    el.style.height = `${h}px`;
    el.style.transform = `translate3d(${x}px, ${y}px, ${z}px) rotateZ(${rz}deg) rotateX(${rx}deg)`;
    if (color) el.style.background = color;
    if (data) Object.entries(data).forEach(([k, v]) => { el.dataset[k] = v; });
    parent.appendChild(el);
    return el;
}

// Uma caixa (móvel, depósito…) com tampo e quatro lados, com sombras diferentes em cada lado
function n3Box(parent, { x, y, z = 0, w, d, h, color, cls = "", data }) {
    const g = document.createElement("div");
    g.className = `n3-group ${cls}`;
    parent.appendChild(g);
    const face = (opts, shade) => n3Face(g, { ...opts, color, cls: `n3-box-face ${shade}`, data });
    face({ x, y, z: z + h, w, h: d }, "top");
    face({ x, y: y + d, z, w, h, rx: 90 }, "front");        // lado da frente (y maior)
    face({ x, y, z, w, h, rx: 90 }, "back");
    face({ x, y, z, w: d, h, rx: 90, rz: 90 }, "left");     // lado esquerdo (x menor)
    face({ x: x + w, y, z, w: d, h, rx: 90, rz: 90 }, "right");
    return g;
}

// Uma parede ao longo de x (dir = "x") ou de y (dir = "y"), com altura h
function n3Wall(parent, { x, y, len, h, dir = "x", cls = "" }) {
    return n3Face(parent, { x, y, z: 0, w: len, h, rx: 90, rz: dir === "y" ? 90 : 0, cls: `n3-wall ${cls}` });
}

// Botão que fica sempre virado para quem olha (anula a rotação da câmara)
function n3Pin(parent, device, label) {
    const [x, y, z] = N3_DEVICES[device].at;
    const pin = document.createElement("button");
    pin.type = "button";
    pin.className = `n3-pin n3-pin-${N3_DEVICES[device].kind}`;
    pin.dataset.n3Device = device;
    pin.style.setProperty("--x", `${x}px`);
    pin.style.setProperty("--y", `${y}px`);
    pin.style.setProperty("--z", `${z}px`);
    pin.innerHTML = `<span class="n3-pin-dot" aria-hidden="true"></span><span class="n3-pin-label">${label}</span>`;
    pin.setAttribute("aria-label", label);
    parent.appendChild(pin);
    return pin;
}

// ---------------------------------------------------------------------
// Construção da casa (uma vez)
// ---------------------------------------------------------------------
function n3Build() {
    const world = n3("n3World");
    if (!world || N3.built) return;
    world.innerHTML = "";
    const { W, D, H } = N3;

    // Terreno, caminho e entrada da garagem
    n3Face(world, { x: -160, y: -120, z: -2, w: W + 360, h: D + 260, cls: "n3-ground" });
    n3Face(world, { x: 60, y: D, z: -1, w: 70, h: 120, cls: "n3-path" });
    n3Face(world, { x: 440, y: D, z: -1, w: 140, h: 120, cls: "n3-drive" });

    // Chão de cada divisão (brilha quando a luz está ligada)
    N3_ROOMS.forEach((room) => {
        const floor = n3Face(world, { x: room.x, y: room.y, z: 0, w: room.w, h: room.d, cls: "n3-floor", color: room.floor, data: { n3Room: room.id } });
        floor.id = `n3Floor-${room.id}`;
        const label = document.createElement("span");
        label.className = "n3-room-label";
        label.textContent = room.name;
        floor.appendChild(label);
    });

    // Paredes interiores (só se veem por dentro)
    const inner = document.createElement("div");
    inner.className = "n3-group n3-inner";
    world.appendChild(inner);
    n3Wall(inner, { x: 0, y: 190, len: 240, h: H, cls: "n3-inner-wall" });
    n3Wall(inner, { x: 240, y: 190, len: 180, h: H, cls: "n3-inner-wall" });
    n3Wall(inner, { x: 420, y: 190, len: 70, h: H, cls: "n3-inner-wall" });
    n3Wall(inner, { x: 540, y: 190, len: 60, h: H, cls: "n3-inner-wall" });
    n3Wall(inner, { x: 200, y: 0, len: 190, h: H, dir: "y", cls: "n3-inner-wall" });
    n3Wall(inner, { x: 400, y: 0, len: 190, h: H, dir: "y", cls: "n3-inner-wall" });
    n3Wall(inner, { x: 240, y: 190, len: 120, h: H, dir: "y", cls: "n3-inner-wall" });
    n3Wall(inner, { x: 420, y: 190, len: 210, h: H, dir: "y", cls: "n3-inner-wall" });

    // Móveis simples
    const furniture = document.createElement("div");
    furniture.className = "n3-group n3-furniture";
    world.appendChild(furniture);
    n3Box(furniture, { x: 24, y: 214, w: 46, d: 130, h: 26, color: "#5b6472" });      // sofá
    n3Box(furniture, { x: 24, y: 214, w: 14, d: 130, h: 46, color: "#4b5462" });
    n3Box(furniture, { x: 98, y: 250, w: 56, d: 60, h: 16, color: "#c99b6d" });       // mesa de centro
    n3Box(furniture, { x: 212, y: 228, w: 10, d: 90, h: 44, color: "#2c3340" });      // televisão
    n3Box(furniture, { x: 250, y: 200, w: 160, d: 36, h: 42, color: "#f1efe9" });     // bancada da cozinha
    n3Box(furniture, { x: 300, y: 300, w: 80, d: 54, h: 30, color: "#c99b6d" });      // mesa
    n3Box(furniture, { x: 30, y: 30, w: 92, d: 120, h: 24, color: "#f4f1ea" });       // cama 1
    n3Box(furniture, { x: 30, y: 30, w: 92, d: 20, h: 40, color: "#a2876b" });
    n3Box(furniture, { x: 230, y: 30, w: 70, d: 110, h: 22, color: "#f4f1ea" });      // cama 2
    n3Box(furniture, { x: 330, y: 20, w: 56, d: 26, h: 70, color: "#b78f67" });       // armário
    n3Box(furniture, { x: 420, y: 24, w: 70, d: 40, h: 26, color: "#ffffff" });       // banheira
    n3Box(furniture, { x: 540, y: 120, w: 40, d: 40, h: 34, color: "#ffffff" });      // lavatório
    n3Box(furniture, { x: 450, y: 250, w: 110, d: 60, h: 32, color: "#4d74c8", cls: "n3-car" });   // carro

    // Ventoinha (pás rodam quando está ligada)
    n3Box(furniture, { x: 183, y: 243, w: 14, d: 14, h: 44, color: "#9aa3ae" });
    const fan = n3Face(furniture, { x: 166, y: 226, z: 46, w: 48, h: 48, cls: "n3-fan" });
    fan.id = "n3Fan";
    fan.innerHTML = '<span></span><span></span><span></span>';

    // Torneira com gotas e depósito de água por fora
    const tap = n3Face(furniture, { x: 382, y: 204, z: 43, w: 26, h: 26, cls: "n3-tap" });
    tap.id = "n3Tap";
    n3Box(furniture, { x: 630, y: 270, w: 60, d: 60, h: 6, color: "#b9c1c9" });
    const tank = n3Box(furniture, { x: 636, y: 276, z: 6, w: 48, d: 48, h: 76, color: "rgba(150, 190, 225, .45)", cls: "n3-tank" });
    tank.id = "n3Tank";
    const water = n3Box(furniture, { x: 640, y: 280, z: 6, w: 40, d: 40, h: 70, color: "#3f86d8", cls: "n3-water" });
    water.id = "n3Water";

    // Poste do sensor de chuva
    n3Box(furniture, { x: 624, y: 426, w: 6, d: 6, h: 82, color: "#7c8792" });
    n3Box(furniture, { x: 614, y: 416, z: 82, w: 26, d: 26, h: 4, color: "#28a8c8" });

    // Árvores
    [[-90, 60], [-110, 330], [700, 60], [-60, 470]].forEach(([tx, ty]) => {
        n3Box(furniture, { x: tx + 14, y: ty + 14, w: 8, d: 8, h: 40, color: "#7a5a3c" });
        n3Box(furniture, { x: tx, y: ty, z: 40, w: 36, d: 36, h: 46, color: "#5f9c5a", cls: "n3-tree" });
    });

    // Paredes exteriores (na vista Interior ficam baixas, como uma maquete cortada)
    const outer = document.createElement("div");
    outer.className = "n3-group n3-outer";
    world.appendChild(outer);
    n3Wall(outer, { x: 0, y: 0, len: W, h: H, cls: "n3-outer-wall n3-back" });
    n3Wall(outer, { x: W, y: 0, len: D, h: H, dir: "y", cls: "n3-outer-wall n3-right-wall" });

    // Parede da frente: troços à volta da janela da sala, da porta e do portão
    const front = [[0, 50], [140, 60], [230, 210], [580, 20]];
    front.forEach(([x, len]) => n3Wall(outer, { x, y: D, len, h: H, cls: "n3-outer-wall n3-front" }));
    n3Wall(outer, { x: 50, y: D, len: 90, h: 40, cls: "n3-outer-wall n3-front" });                         // por baixo da janela
    n3Face(outer, { x: 50, y: D, z: 108, w: 90, h: 10, rx: 90, cls: "n3-outer-wall n3-front" });           // por cima da janela
    n3Face(outer, { x: 200, y: D, z: 90, w: 30, h: 28, rx: 90, cls: "n3-outer-wall n3-front" });           // por cima da porta
    n3Face(outer, { x: 440, y: D, z: 96, w: 140, h: 22, rx: 90, cls: "n3-outer-wall n3-front" });          // por cima do portão
    n3Face(outer, { x: 200, y: D, z: 0, w: 30, h: 90, rx: 90, cls: "n3-door" });                           // porta de entrada

    // Janela da sala: vidro que roda para abrir
    const win = n3Face(outer, { x: 50, y: D, z: 40, w: 90, h: 68, rx: 90, cls: "n3-window-frame" });
    win.innerHTML = '<span class="n3-sash" id="n3Sash"></span>';
    win.dataset.n3Device = "window1";

    // Portão da garagem: sobe quando abre
    const gateFrame = n3Face(outer, { x: 440, y: D, z: 0, w: 140, h: 96, rx: 90, cls: "n3-gate-frame" });
    gateFrame.innerHTML = '<span class="n3-gate" id="n3Gate"></span>';
    gateFrame.dataset.n3Device = "gate";

    // Parede esquerda com o estore do quarto 1
    n3Wall(outer, { x: 0, y: 0, len: 50, h: H, dir: "y", cls: "n3-outer-wall n3-left" });
    n3Wall(outer, { x: 0, y: 140, len: 260, h: H, dir: "y", cls: "n3-outer-wall n3-left" });
    n3Face(outer, { x: 0, y: 50, z: 0, w: 90, h: 40, rx: 90, rz: 90, cls: "n3-outer-wall n3-left" });
    n3Face(outer, { x: 0, y: 50, z: 108, w: 90, h: 10, rx: 90, rz: 90, cls: "n3-outer-wall n3-left" });
    const blind = n3Face(outer, { x: 0, y: 50, z: 40, w: 90, h: 68, rx: 90, rz: 90, cls: "n3-window-frame n3-blind-frame" });
    blind.innerHTML = '<span class="n3-blind" id="n3Blind"></span>';
    blind.dataset.n3Device = "window2";

    // Telhado de duas águas com painéis solares (só na vista Exterior)
    const roof = document.createElement("div");
    roof.className = "n3-group n3-roof";
    world.appendChild(roof);
    const slope = Math.hypot(D / 2, 70);
    const angle = Math.atan2(70, D / 2) * 180 / Math.PI;
    const back = n3Face(roof, { x: -14, y: -14, z: H, w: W + 28, h: slope + 14, cls: "n3-roof-side" });
    back.style.transform = `translate3d(-14px, -14px, ${H}px) rotateX(${angle}deg)`;
    back.style.transformOrigin = "0 0";
    const frontRoof = n3Face(roof, { x: -14, y: D / 2, z: H + 70, w: W + 28, h: slope + 14, cls: "n3-roof-side n3-roof-front" });
    frontRoof.style.transform = `translate3d(-14px, ${D / 2}px, ${H + 70}px) rotateX(${-angle}deg)`;
    frontRoof.style.transformOrigin = "0 0";
    frontRoof.innerHTML = '<span class="n3-solar"></span><span class="n3-solar"></span>';

    // Botões dos equipamentos
    const pins = document.createElement("div");
    pins.className = "n3-group n3-pins";
    world.appendChild(pins);
    ["window1", "window2", "gate", "fan", "faucet"].forEach((device) => n3Pin(pins, device, live3DDeviceName(device)));
    LIGHT_IDS.forEach((device) => n3Pin(pins, device, `Luz ${live3DDeviceName(device)}`));
    Object.entries(N3_SENSOR_NAMES).forEach(([device, name]) => n3Pin(pins, device, name.split(" (")[0]));

    // Chuva (gotas por cima da casa)
    const rain = n3("n3Rain");
    if (rain && !rain.childElementCount) {
        for (let i = 0; i < 70; i += 1) {
            const drop = document.createElement("i");
            drop.style.left = `${(i * 37) % 100}%`;
            drop.style.animationDelay = `${(i % 10) * -0.11}s`;
            drop.style.animationDuration = `${0.55 + (i % 5) * 0.08}s`;
            rain.appendChild(drop);
        }
    }

    N3.built = true;
    n3ApplyCamera();
}

// ---------------------------------------------------------------------
// Câmara e vistas
// ---------------------------------------------------------------------
const N3_VIEWS = {
    exterior: { rx: 58, rz: -34 },
    interior: { rx: 52, rz: -30 },
    planta: { rx: 0, rz: 0 }
};

// A casa cabe sempre no palco: o tamanho depende da largura e da altura disponíveis
function n3Fit() {
    const viewport = document.querySelector(".n3-viewport");
    const world = n3("n3World");
    if (!viewport || !world) return;
    // Com o Início escondido (outra página aberta) o palco mede 0: não mexer, senão a casa fica minúscula ao voltar.
    if (!viewport.clientWidth || !viewport.clientHeight) return;
    const fit = Math.min(viewport.clientWidth / 980, viewport.clientHeight / 720, 1.15);
    world.style.setProperty("--fit", Math.max(0.32, fit).toFixed(3));
}

function n3ApplyCamera() {
    const world = n3("n3World");
    if (!world) return;
    n3Fit();
    world.style.setProperty("--rx", `${N3.rx}deg`);
    world.style.setProperty("--rz", `${N3.rz}deg`);
    world.style.setProperty("--zoom", N3.zoom);
}

function n3SetView(view) {
    if (!N3_VIEWS[view]) return;
    N3.view = view;
    Object.assign(N3, N3_VIEWS[view]);
    const stage = n3("n3Stage");
    stage.dataset.view = view;
    document.querySelectorAll("[data-n3-view]").forEach((button) => {
        const active = button.dataset.n3View === view;
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
    });
    n3ApplyCamera();
}

function n3Rotate(step) {
    N3.rz = ((N3.rz + step + 540) % 360) - 180;
    n3ApplyCamera();
}

function n3Zoom(step) {
    N3.zoom = Math.min(1.6, Math.max(0.6, Math.round((N3.zoom + step) * 100) / 100));
    n3ApplyCamera();
}

function n3Reset() {
    N3.zoom = 1;
    n3SetView(N3.view);
}

// ---------------------------------------------------------------------
// Estado ao vivo: luzes, janela, estore, portão, ventoinha, água, chuva, gás
// ---------------------------------------------------------------------
function n3DeviceOn(device, state) {
    if (isLight(device)) return Boolean(state.lights && state.lights[lightIndex(device)]);
    if (device === "fan") return Boolean(state.fanOn);
    if (device === "faucet") return Boolean(state.faucetOn);
    if (device === "window1" || device === "window2") return state.windows && state.windows[Number(device.slice(-1)) - 1] === "open";
    if (device === "gate") return state.gate === "open";
    if (device === "gas") return state.gasAlarm === true;
    if (device === "motion") return state.motionDetected === true;
    if (device === "rain") return state.rainDetected === true;
    if (device === "water") return state.waterLow === true;
    return false;
}

function n3SensorValue(device, state) {
    const dec = (value, digits = 1) => (Number.isFinite(Number(value)) ? decimalText(Number(value), digits) : "--");
    if (device === "climate") return `${dec(state.temperatureC)} °C · humidade ${dec(state.humidityPercent, 0)} %`;
    if (device === "gas") return state.gasAlarm ? "Gás detetado! Janela aberta e família avisada" : (state.gasSensorReady === false ? "A aquecer o sensor" : "Sem gás");
    if (device === "motion") return state.motionDetected ? "Movimento agora" : "Sem movimento";
    if (device === "rain") return state.rainDetected ? "Está a chover" : "Sem chuva";
    if (device === "water") return state.waterLow ? "Depósito vazio: a bomba não liga" : `Depósito a ${dec(state.waterLevelPercent, 0)} %`;
    if (device === "screen") return (typeof houseScreenLines === "function" ? houseScreenLines() : []).join(" · ") || "Ecrã desligado";
    return "";
}

function n3Render() {
    const stage = n3("n3Stage");
    if (!stage || !N3.built) return;
    const state = n3State();
    stage.classList.toggle("n3-offline", !state);
    if (!state) { n3RenderCard(); return; }

    N3_ROOMS.forEach((room) => {
        const floor = n3(`n3Floor-${room.id}`);
        if (floor) floor.classList.toggle("lit", n3DeviceOn(room.light, state));
    });
    document.querySelectorAll(".n3-pin").forEach((pin) => {
        const device = pin.dataset.n3Device;
        pin.classList.toggle("on", n3DeviceOn(device, state));
        pin.classList.toggle("alert", (device === "gas" && state.gasAlarm) || (device === "water" && state.waterLow));
    });
    stage.classList.toggle("raining", state.rainDetected === true);
    stage.classList.toggle("gas", state.gasAlarm === true);
    stage.classList.toggle("night", Number(state.luminosityLux) < 60);
    n3("n3Sash").classList.toggle("open", n3DeviceOn("window1", state));
    n3("n3Blind").classList.toggle("open", n3DeviceOn("window2", state));
    n3("n3Gate").classList.toggle("open", n3DeviceOn("gate", state));
    n3("n3Fan").classList.toggle("spin", n3DeviceOn("fan", state));
    n3("n3Tap").classList.toggle("running", n3DeviceOn("faucet", state));
    const level = Math.min(100, Math.max(0, Number(state.waterLevelPercent) || 0));
    n3("n3Water").style.setProperty("--level", level / 100);
    n3("n3Water").classList.toggle("low", state.waterLow === true);

    // Faixa de estado por baixo da casa
    const open = [];
    if (n3DeviceOn("window1", state)) open.push(live3DDeviceName("window1"));
    if (n3DeviceOn("window2", state)) open.push(live3DDeviceName("window2"));
    if (n3DeviceOn("gate", state)) open.push(live3DDeviceName("gate"));
    const lightsOn = LIGHT_IDS.filter((d) => n3DeviceOn(d, state)).length;
    n3("n3Status").textContent =
        `${lightsOn} ${lightsOn === 1 ? "luz ligada" : "luzes ligadas"} · ` +
        (open.length ? `aberto: ${open.join(", ")}` : "tudo fechado") +
        (state.fanOn ? " · ventoinha ligada" : "");
    n3RenderRooms(state);
    n3RenderEnergy();
    n3RenderCard();
}

// Energia de hoje e poupança dos últimos 7 dias (os mesmos números da página Energia)
function n3RenderEnergy() {
    if (typeof energyData !== "function" || !n3("n3EnergyToday")) return;
    const { days, price } = energyData();
    if (!days.length) { n3("n3EnergyToday").textContent = "--"; return; }
    const today = days[days.length - 1];
    const wh = dayTotalWh(today);
    n3("n3EnergyToday").textContent = `${decimalText(wh / 1000, 2)} kWh`;
    n3("n3EnergyCost").textContent = `${formatEuro(wh / 1000 * price)} · estimativa`;
    const savedWh = days.slice(-7).reduce((sum, day) => sum + (Number(day.savedWh) || 0), 0);
    n3("n3Saving").textContent = formatEuro(savedWh / 1000 * price);
}

// "aberta", "fechado", "ligada"… com o género certo do nome (o estore e o portão são masculinos)
function n3StateWord(device, on) {
    const moves = N3_DEVICES[device].kind === "window" || N3_DEVICES[device].kind === "gate";
    const masculine = device === "window2" || device === "gate";
    const word = moves ? (on ? "abert" : "fechad") : (on ? "ligad" : "desligad");
    return word + (masculine ? "o" : "a");
}

// Lista de divisões no painel da esquerda
function n3RenderRooms(state) {
    const list = n3("n3RoomList");
    if (!list) return;
    list.innerHTML = "";
    N3_ROOMS.forEach((room) => {
        const on = n3DeviceOn(room.light, state);
        const devices = Object.entries(N3_DEVICES).filter(([, info]) => info.room === room.id && info.kind !== "light" && info.kind !== "sensor");
        const extra = devices.map(([device]) => `${live3DDeviceName(device)} ${n3StateWord(device, n3DeviceOn(device, state))}`);
        const button = document.createElement("button");
        button.type = "button";
        button.className = `n3-room-button${on ? " on" : ""}${N3.selected === `room:${room.id}` ? " active" : ""}`;
        button.dataset.n3Room = room.id;
        button.innerHTML = `<span class="n3-room-bulb" aria-hidden="true"></span><span><strong>${room.name}</strong><small>${on ? "Luz ligada" : "Luz desligada"}${extra.length ? ` · ${extra.join(" · ")}` : ""}</small></span>`;
        list.appendChild(button);
    });
}

// ---------------------------------------------------------------------
// Cartão de controlo (abre ao carregar num equipamento ou numa divisão)
// ---------------------------------------------------------------------
function n3Open(target) {
    N3.selected = target;
    if (target && target.startsWith("room:") && N3.view === "exterior") n3SetView("interior");
    n3Render();
}

function n3Close() {
    N3.selected = null;
    n3Render();
}

function n3ControlButtons(device, state) {
    const kind = N3_DEVICES[device].kind;
    const on = n3DeviceOn(device, state);
    if (kind === "window" || kind === "gate") {
        return [
            ["open", "Abrir", "M6 15l6-6 6 6", on],
            ["stop", "Parar", "M8 8h8v8H8z", false],
            ["close", "Fechar", "M6 9l6 6 6-6", !on]
        ];
    }
    return [
        ["on", device === "faucet" ? "Abrir 60 s" : "Ligar", "M12 3v9M6.3 7.3a8 8 0 1 0 11.4 0", on],
        ["off", device === "faucet" ? "Fechar" : "Desligar", "M6 6l12 12M18 6 6 18", !on]
    ];
}

function n3RenderCard() {
    const card = n3("n3Card");
    if (!card) return;
    const target = N3.selected;
    document.querySelectorAll(".n3-pin").forEach((pin) => pin.classList.toggle("selected", pin.dataset.n3Device === target));
    document.querySelectorAll(".n3-floor").forEach((floor) => floor.classList.toggle("selected", `room:${floor.dataset.n3Room}` === target));
    if (!target) { card.hidden = true; return; }
    const state = n3State();
    card.hidden = false;
    const body = n3("n3CardBody");
    body.innerHTML = "";

    if (target.startsWith("room:")) {
        const room = N3_ROOMS.find((r) => r.id === target.slice(5));
        n3("n3CardTitle").textContent = room.name;
        n3("n3CardKicker").textContent = "Divisão";
        n3("n3CardStatus").textContent = state && n3DeviceOn(room.light, state) ? "Luz ligada" : "Luz desligada";
        n3("n3CardStatus").className = `n3-chip ${state && n3DeviceOn(room.light, state) ? "on" : ""}`;
        Object.entries(N3_DEVICES).filter(([, info]) => info.room === room.id).forEach(([device]) => {
            const row = document.createElement("button");
            row.type = "button";
            row.className = "n3-card-row";
            row.dataset.n3Device = device;
            const name = N3_SENSOR_NAMES[device] || (isLight(device) ? `Luz ${live3DDeviceName(device)}` : live3DDeviceName(device));
            const value = N3_SENSOR_NAMES[device] ? n3SensorValue(device, state || {}) : (state ? live3DDeviceStatus(device, state).split(" · ")[0] : "--");
            row.innerHTML = `<strong>${name}</strong><span>${value}</span>`;
            body.appendChild(row);
        });
        return;
    }

    const info = N3_DEVICES[target];
    const isSensor = info.kind === "sensor";
    const roomName = info.room ? N3_ROOMS.find((r) => r.id === info.room).name : "Exterior";
    n3("n3CardKicker").textContent = isSensor ? `Sensor · ${roomName}` : roomName;
    n3("n3CardTitle").textContent = N3_SENSOR_NAMES[target] || (isLight(target) ? `Luz ${live3DDeviceName(target)}` : live3DDeviceName(target));
    const chip = n3("n3CardStatus");
    if (!state) {
        chip.textContent = "Sem comunicação";
        chip.className = "n3-chip warn";
        body.innerHTML = '<p class="n3-card-note">A casa não está a responder. Veja a ligação nas Definições.</p>';
        return;
    }
    if (isSensor) {
        const alert = n3DeviceOn(target, state) && (target === "gas" || target === "water");
        chip.textContent = alert ? "Atenção" : "Só leitura";
        chip.className = `n3-chip ${alert ? "warn" : ""}`;
        body.innerHTML = `<p class="n3-card-value">${n3SensorValue(target, state)}</p>`;
        if (target === "screen") body.innerHTML += '<p class="n3-card-note">Quando a casa faz alguma coisa sozinha, o ecrã explica-o durante 10 segundos.</p>';
        return;
    }
    const on = n3DeviceOn(target, state);
    const status = live3DDeviceStatus(target, state);
    chip.textContent = status.split(" · ")[0];
    chip.className = `n3-chip ${on ? "on" : ""}`;
    const row = document.createElement("div");
    row.className = "n3-actions";
    n3ControlButtons(target, state).forEach(([action, label, path, current]) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = `n3-action${current ? " current" : ""}`;
        button.dataset.n3Action = action;
        button.dataset.n3Target = target;
        button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg><span>${label}</span>`;
        row.appendChild(button);
    });
    body.appendChild(row);
    const note = document.createElement("p");
    note.className = "n3-card-note";
    note.textContent = status.split(" · ").slice(1).join(" · ");
    body.appendChild(note);
}

async function n3Act(device, action) {
    if (action === "stop") { await stopMovements(device); return; }
    const value = action === "open" || action === "on";
    await controlDevice(device, value);   // regista no histórico e avisa, como nas outras páginas
}

// ---------------------------------------------------------------------
// Eventos
// ---------------------------------------------------------------------
function n3Init() {
    const stage = n3("n3Stage");
    if (!stage) return;
    n3Build();
    n3SetView("exterior");

    stage.addEventListener("click", (event) => {
        const action = event.target.closest("[data-n3-action]");
        if (action) { n3Act(action.dataset.n3Target, action.dataset.n3Action); return; }
        if (event.target.closest("#n3CardClose")) { n3Close(); return; }
        if (event.target.closest("#n3Card")) {
            const row = event.target.closest("[data-n3-device]");
            if (row) n3Open(row.dataset.n3Device);
            return;
        }
        if (N3.dragged) return;
        const deviceEl = event.target.closest("[data-n3-device]");
        if (deviceEl) { n3Open(deviceEl.dataset.n3Device); return; }
        const roomEl = event.target.closest("[data-n3-room]");
        if (roomEl) { n3Open(`room:${roomEl.dataset.n3Room}`); return; }
        if (event.target.closest(".n3-viewport")) n3Close();
    });

    document.querySelectorAll("[data-n3-view]").forEach((button) => button.addEventListener("click", () => n3SetView(button.dataset.n3View)));
    n3("n3RotateLeft").addEventListener("click", () => n3Rotate(-30));
    n3("n3RotateRight").addEventListener("click", () => n3Rotate(30));
    n3("n3ZoomIn").addEventListener("click", () => n3Zoom(0.15));
    n3("n3ZoomOut").addEventListener("click", () => n3Zoom(-0.15));
    n3("n3Reset").addEventListener("click", n3Reset);
    n3("n3RoomList").addEventListener("click", (event) => {
        const room = event.target.closest("[data-n3-room]");
        if (room) n3Open(`room:${room.dataset.n3Room}`);
    });
    document.querySelectorAll("[data-n3-go]").forEach((button) => button.addEventListener("click", () => {
        const page = button.dataset.n3Go;
        if (page === "alerts") openNotifications();
        else if (page === "simulate") document.getElementById("simulatorHome").scrollIntoView({ behavior: "smooth", block: "start" });
        else navigateToPage(page);
    }));

    // Arrastar para rodar (rato ou dedo)
    const viewport = stage.querySelector(".n3-viewport");
    let start = null;
    viewport.addEventListener("pointerdown", (event) => {
        if (event.target.closest("button")) return;
        start = { x: event.clientX, y: event.clientY, rz: N3.rz, rx: N3.rx };
        N3.dragged = false;
    });
    window.addEventListener("pointermove", (event) => {
        if (!start) return;
        const dx = event.clientX - start.x;
        const dy = event.clientY - start.y;
        if (Math.abs(dx) + Math.abs(dy) > 6) N3.dragged = true;
        if (!N3.dragged) return;
        N3.rz = start.rz + dx * 0.4;
        N3.rx = Math.min(75, Math.max(0, start.rx - dy * 0.3));
        n3ApplyCamera();
    });
    window.addEventListener("pointerup", () => {
        start = null;
        window.setTimeout(() => { N3.dragged = false; }, 0);
    });
    viewport.addEventListener("wheel", (event) => {
        if (!event.ctrlKey && !event.metaKey) return;   // a roda sozinha continua a fazer scroll na página
        event.preventDefault();
        n3Zoom(event.deltaY < 0 ? 0.08 : -0.08);
    }, { passive: false });
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && N3.selected) n3Close();
    });

    // Sempre que o estado da casa muda, a casa 3D acompanha
    const baseRenderState = renderState;
    renderState = function renderStateWith3D(state) {
        baseRenderState(state);
        n3Render();
    };
    window.setInterval(n3Render, 2000);
    window.addEventListener("resize", n3Fit);
    n3Render();
}

n3Init();

// Volta a ajustar o tamanho da casa sempre que o palco muda de tamanho (por exemplo, ao voltar ao Início).
if (typeof ResizeObserver === "function") {
    const n3Watch = () => {
        const viewport = document.querySelector(".n3-viewport");
        if (!viewport) return false;
        new ResizeObserver(() => n3Fit()).observe(viewport);
        return true;
    };
    if (!n3Watch()) document.addEventListener("DOMContentLoaded", n3Watch);
}
