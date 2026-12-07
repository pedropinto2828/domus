/* DOMUS+ — casa completa no site: portão, alarme de gás, depósito da torneira, besouro e ecrã.
 *
 * As regras são as MESMAS do firmware (casa.h):
 *  - gás (MQ-2): só conta depois de o sensor aquecer; 3 s seguidos = alarme; normal durante 30 s = fim.
 *    Com gás a janela ABRE, mesmo a chover, e nenhum modo, horário ou regra a fecha. A ventoinha e as
 *    luzes NÃO ligam: um relé a ligar pode fazer uma faísca.
 *  - depósito: abaixo de 15 % durante 5 s a bomba desliga e não volta a ligar até haver água.
 *  - portão: fecha sozinho ao fim de "gateAutoCloseMin" minutos aberto (0 = nunca).
 *  - besouro: gás (0,4 s sim / 0,4 s não) > intruso no modo Ausente (30 s) > 3 bipes do pedido de ajuda.
 *
 * Com a casa ligada, é a ESP32 que decide e este ficheiro só mostra o estado.
 * Em demonstração, é este site que aplica as regras aos valores do simulador.
 */
const GAS_CONFIRM_MS = 3000;
const GAS_CLEAR_MS = 30000;
const WATER_MIN_PERCENT = 15;
const WATER_CONFIRM_MS = 5000;
const WATER_CLEAR_MS = 10000;

const casaGas = { badSince: 0, okSince: 0, active: false };
const casaWater = { badSince: 0, okSince: 0, active: false };
let casaGasDetected = false;          // leitura "crua" do sensor (caixa "Gás" do simulador)
let casaGasSilenced = false;
let casaIntruderSince = 0;
let casaBeepSince = 0;
let casaGateOpenedAt = 0;
let casaLastMotion = false;
let casaLastRemoteGas = false;
let casaLcdPage = 0;

/* ---------- as mesmas decisões do casa.h ---------- */
function holdAlarmStep(alarm, bad, now, onMs, offMs) {
    if (bad) {
        alarm.okSince = 0;
        if (alarm.active) return 0;
        if (!alarm.badSince) alarm.badSince = now;
        if (now - alarm.badSince >= onMs) { alarm.active = true; alarm.badSince = 0; return 1; }
        return 0;
    }
    alarm.badSince = 0;
    if (!alarm.active) return 0;
    if (!alarm.okSince) alarm.okSince = now;
    if (now - alarm.okSince >= offMs) { alarm.active = false; alarm.okSince = 0; return -1; }
    return 0;
}
const pumpAllowed = (percent) => !Number.isFinite(percent) || percent < 0 || percent >= WATER_MIN_PERCENT;
const gateAutoCloseDue = (open, openedAt, now, minutes) =>
    open && minutes > 0 && openedAt > 0 && now - openedAt >= minutes * 60000;

function buzzerPattern() {
    if (demoState.gasAlarm && !casaGasSilenced) return "gas";
    if (casaIntruderSince && Date.now() - casaIntruderSince < 30000) return "intruder";
    if (casaBeepSince && Date.now() - casaBeepSince < 1500) return "beep";
    return "off";
}

/* ---------- silenciar o besouro (botão, Telegram, Siri) ---------- */
async function silenceAlarm(source = "aplicação") {
    if (connectionMode === "esp32") {
        try {
            const state = await apiRequest("/api/alarm/silence", { method: "POST" });
            renderState(state);
            showToast("Besouro silenciado.");
        } catch (error) {
            showToast(error.message);
        }
        return;
    }
    casaGasSilenced = demoState.gasAlarm === true;
    casaIntruderSince = 0;
    casaBeepSince = 0;
    demoState.alarmSounding = false;
    appendHistory({ device: "Alarme", action: "Silenciar", source, result: "besouro calado; o alarme de gás continua no ecrã (simulação)" });
    showToast("🔕 Besouro silenciado.");
    renderState(demoState);
}

/* ---------- ciclo da casa em demonstração (de segundo a segundo) ---------- */
function casaNotice(title, message, tag, severity = "warning") {
    if (typeof sendPhoneNotice === "function") sendPhoneNotice(title, message, tag, 5);
    addNotification({ title, message, severity });
    if (typeof pushSimLog === "function") pushSimLog(`${title} — ${message}`);
}

function casaTick() {
    if (connectionMode !== "demo") return;
    const now = Date.now();
    let changed = false;

    // Gás
    const gas = holdAlarmStep(casaGas, casaGasDetected, now, GAS_CONFIRM_MS, GAS_CLEAR_MS);
    if (gas === 1) {
        demoState.gasAlarm = true;
        casaGasSilenced = false;
        demoState.windows[0] = "open";   // abre mesmo a chover
        appendHistory({ device: "Alarme de gás", action: "Gás detetado", source: "segurança", result: "janela aberta e besouro a tocar; ventoinha e luzes não foram ligadas (simulação)" });
        casaNotice("Alarme de gás", "O sensor detetou gás. Abri a janela. Não acendas luzes nem lume, areja e sai de casa; se o cheiro continuar, liga 112.", "warning");
        showToast("⚠️ Alarme de gás: janela aberta, besouro a tocar.");
        changed = true;
    } else if (gas === -1) {
        demoState.gasAlarm = false;
        casaGasSilenced = false;
        appendHistory({ device: "Alarme de gás", action: "Gás já não detetado", source: "segurança", result: "o sensor está normal há 30 s (simulação)" });
        casaNotice("Gás já não detetado", "O sensor está normal há 30 segundos. A janela continua aberta para arejar.", "white_check_mark", "info");
        if (demoState.rainDetected && demoState.windows[0] !== "closed") {
            baseSimApplyCasa("window1", false, "segurança", "está a chover e o alarme de gás acabou");
        }
        changed = true;
    }

    // Depósito da torneira
    const level = Number(demoState.waterLevelPercent);
    const water = holdAlarmStep(casaWater, Number.isFinite(level) && level >= 0 && level < WATER_MIN_PERCENT, now, WATER_CONFIRM_MS, WATER_CLEAR_MS);
    if (water === 1) {
        demoState.waterLow = true;
        if (demoState.faucetOn) { demoState.faucetOn = false; faucetDemoStopsAt = 0; }
        appendHistory({ device: simDeviceName("faucet"), action: "Depósito sem água", source: "segurança", result: `nível abaixo de ${WATER_MIN_PERCENT} %; bomba bloqueada (simulação)` });
        casaNotice("Depósito sem água", "O depósito da torneira está quase vazio. A bomba não liga até ser cheio.", "droplet");
        changed = true;
    } else if (water === -1) {
        demoState.waterLow = false;
        appendHistory({ device: simDeviceName("faucet"), action: "Depósito com água", source: "segurança", result: "a bomba pode voltar a ligar (simulação)" });
        changed = true;
    }

    // Portão: fecha sozinho
    const minutes = Number.isInteger(houseSettings.gateAutoCloseMin) ? houseSettings.gateAutoCloseMin : 3;
    if (gateAutoCloseDue(demoState.gate === "open", casaGateOpenedAt, now, minutes)) {
        demoState.gate = "closed";
        casaGateOpenedAt = 0;
        appendHistory({ device: simDeviceName("gate"), action: "Fechar automaticamente", source: "temporizador", result: `portão aberto há ${minutes} min (simulação)` });
        if (typeof pushSimLog === "function") pushSimLog(`Fechar ${simDeviceName("gate").toLowerCase()} — temporizador: aberto há ${minutes} min`);
        changed = true;
    }

    // Intruso: movimento com a casa em modo Ausente
    const motion = demoState.motionDetected === true;
    if (motion && !casaLastMotion && demoState.activeMode === "away" && houseSettings.alarmSound !== false) {
        casaIntruderSince = now;
        changed = true;
    }
    casaLastMotion = motion;

    const sounding = buzzerPattern() !== "off";
    if (sounding !== demoState.alarmSounding) { demoState.alarmSounding = sounding; changed = true; }
    if (changed) renderState(demoState);
    else renderCasa(demoState);
}

/* ---------- mostrar ---------- */
function lcdLines(state) {
    const t = (value) => (Number.isFinite(value) ? `${value.toFixed(1)} C` : "--");
    if (state.gasAlarm) return ["ALARME DE GAS!", "Janela aberta"];
    const w = state.windows || [];
    const modes = { auto: "Automatico", eco: "ECO", night: "Noite", away: "Ausente" };
    const pages = [
        [`Dentro ${t(state.temperatureC)}`, `Fora   ${t(state.temperatureOutC)}`],
        [`Janela: ${w[0] === "open" ? "aberta" : w[0] === "closed" ? "fechada" : "?"}`, `Estore: ${w[1] === "open" ? "em cima" : w[1] === "closed" ? "em baixo" : "?"}`],
        [`Portao: ${state.gate === "open" ? "aberto" : state.gate === "closed" ? "fechado" : "?"}`, `Modo ${modes[state.activeMode] || "Automatico"}`]
    ];
    return pages[casaLcdPage % pages.length];
}

function renderCasa(state) {
    const s = state || {};
    const known = Boolean(state);
    const gasAlarm = s.gasAlarm === true;
    const level = Number.isFinite(s.waterLevelPercent) ? s.waterLevelPercent : null;
    const sounding = s.alarmSounding === true;
    // Os 3 bipes do pedido de ajuda também fazem tocar o besouro, mas não são um alarme
    const helpBeeps = sounding && !gasAlarm && connectionMode === "demo" && buzzerPattern() === "beep";

    // Gás
    $("gasStatus").textContent = !known ? "Sem comunicação"
        : gasAlarm ? "ALARME: gás detetado"
        : s.gasSensorReady === false ? "Sensor a aquecer (2 min depois de ligar)" : "Normal";
    $("gasCard").classList.toggle("alert", gasAlarm);
    $("gasCard").classList.toggle("ok", known && !gasAlarm && s.gasSensorReady !== false);

    // Depósito
    $("waterStatus").textContent = !known ? "Sem comunicação"
        : level === null ? "Sem leitura (calibrar o sensor)"
        : s.waterLow ? `${level} % · sem água: bomba bloqueada` : `${level} %`;
    $("waterBar").style.width = `${level === null ? 0 : Math.max(0, Math.min(100, level))}%`;
    $("waterCard").classList.toggle("alert", s.waterLow === true);
    $("waterCard").classList.toggle("ok", known && level !== null && !s.waterLow);

    // Besouro
    $("alarmStatus").textContent = !known ? "Sem comunicação"
        : sounding ? (gasAlarm ? "A tocar: gás" : "A tocar") : gasAlarm ? "Silenciado (o alarme de gás continua)" : "Calado";
    $("alarmCard").classList.toggle("alert", sounding);
    $("silenceButton").disabled = !known || !(sounding || gasAlarm);

    // Ecrã
    const lcdOn = known && s.lcdAvailable !== false;
    $("lcdStatus").textContent = !known ? "Sem comunicação" : lcdOn ? "Ligado (muda de 3 em 3 s)" : "Não ligado (é opcional)";
    const [l1, l2] = lcdOn ? lcdLines(s) : ["", ""];
    $("lcdPreview").textContent = `${l1.padEnd(16).slice(0, 16)}\n${l2.padEnd(16).slice(0, 16)}`;
    $("lcdPreview").hidden = !lcdOn;

    // Portão
    const minutes = Number.isInteger(houseSettings.gateAutoCloseMin) ? houseSettings.gateAutoCloseMin : 3;
    $("gateHint").textContent = minutes > 0
        ? `Fecha sozinho ao fim de ${minutes} min aberto (Definições).`
        : "Não fecha sozinho (Definições).";

    // Início: faixa vermelha
    const hero = $("heroAlert");
    const heroText = gasAlarm ? "⚠️ Alarme de gás: a janela foi aberta. Não acendas luzes nem lume."
        : s.waterLow ? "💧 O depósito da torneira está sem água."
        : helpBeeps ? "🔔 3 bipes: o pedido de ajuda foi ouvido em casa."
        : sounding ? "🔔 O alarme está a tocar (movimento com a casa em modo Ausente)." : "";
    hero.hidden = !heroText;
    $("heroAlertText").textContent = heroText;
    $("heroSilence").hidden = helpBeeps || !(sounding || gasAlarm);

    // Com gás, a decisão da casa é a segurança (não a gestão térmica)
    if (gasAlarm) {
        $("heroDecision").textContent = "Alarme de gás: janela aberta para arejar; a ventoinha e as luzes não ligam.";
        $("simVerdict").textContent = "Segurança primeiro: há gás, a janela fica aberta.";
    }

    // Vista 3D
    const viewport = $("live3dViewport");
    if (viewport) viewport.classList.toggle("env-gas", gasAlarm);
}

/* ---------- ligação às funções do app.js e do interativo.js ---------- */
const baseRenderStateCasa = renderState;
renderState = function renderStateWithCasa(state) {
    baseRenderStateCasa(state);
    renderCasa(state);
    // Com a casa ligada: avisos no site quando o alarme de gás começa
    if (connectionMode === "esp32" && state && state.connected === true) {
        if (state.gasAlarm === true && !casaLastRemoteGas) {
            addNotification({ title: "Alarme de gás", message: "A ESP32 detetou gás e abriu a janela.", severity: "warning" });
        }
        casaLastRemoteGas = state.gasAlarm === true;
    }
};

const baseControlDeviceCasa = controlDevice;
controlDevice = async function controlDeviceWithCasa(device, value) {
    if (connectionMode === "demo") {
        if (device === "window1" && !value && demoState.gasAlarm) {
            appendHistory({ device: simDeviceName("window1"), action: "Fechar", source: "aplicação", result: "bloqueada: alarme de gás, a janela fica aberta para arejar (simulação)" });
            showToast("Bloqueada: com o alarme de gás a janela fica aberta.");
            return false;
        }
        if (device === "faucet" && value && !pumpAllowed(Number(demoState.waterLevelPercent))) {
            appendHistory({ device: simDeviceName("faucet"), action: "Ligar", source: "aplicação", result: "bloqueada: o depósito está sem água (simulação)" });
            showToast("Bloqueada: o depósito está sem água.");
            return false;
        }
    }
    const ok = await baseControlDeviceCasa(device, value);
    if (ok && device === "gate") casaGateOpenedAt = value ? Date.now() : 0;
    return ok;
};

const baseApplyDemoProfileCasa = applyDemoProfile;
applyDemoProfile = function applyDemoProfileWithCasa(mode) {
    const before = demoState.gate;
    baseApplyDemoProfileCasa(mode);
    if (demoState.gasAlarm) demoState.windows[0] = "open";   // com gás nenhum modo fecha a janela
    if (demoState.gate === "open" && before !== "open") casaGateOpenedAt = Date.now();
    if (demoState.gate === "closed") casaGateOpenedAt = 0;
};

// Regras do simulador (chuva, gestão térmica, automatizações): com gás a janela não fecha
const baseSimApplyCasa = simApply;
simApply = function simApplyWithCasa(device, value, source, reason) {
    if (device === "window1" && !value && demoState.gasAlarm) return false;
    if (device === "faucet" && value && !pumpAllowed(Number(demoState.waterLevelPercent))) return false;
    if (device === "gate") {
        const target = value ? "open" : "closed";
        if (demoState.gate === target) return false;
        demoState.gate = target;
        casaGateOpenedAt = value ? Date.now() : 0;
        appendHistory({ device: simDeviceName("gate"), action: value ? "Abrir" : "Fechar", source, result: `simulação · ${reason}` });
        if (typeof pushSimLog === "function") pushSimLog(`${value ? "Abrir" : "Fechar"} ${simDeviceName("gate").toLowerCase()} — ${source}: ${reason}`);
        return true;
    }
    return baseSimApplyCasa(device, value, source, reason);
};

// Simulador: caixa "Gás" e nível do depósito
const baseReadSimulatorCasa = readSimulatorInputs;
readSimulatorInputs = function readSimulatorInputsWithCasa() {
    if (connectionMode === "demo") {
        casaGasDetected = $("simGas").checked;
        demoState.waterLevelPercent = Number($("simWater").value);
    }
    baseReadSimulatorCasa();
    casaTick();
};

const baseRenderSimulatorCasa = renderSimulator;
renderSimulator = function renderSimulatorWithCasa(state) {
    baseRenderSimulatorCasa(state);
    const isDemo = connectionMode === "demo";
    $("simGas").checked = isDemo ? casaGasDetected : Boolean(state && state.gasAlarm);
    const level = state && Number.isFinite(state.waterLevelPercent) ? state.waterLevelPercent : 0;
    if (document.activeElement !== $("simWater")) $("simWater").value = level;
    $("simWaterValue").textContent = `${Math.round(Number($("simWater").value))} %`;
    if (state && state.gasAlarm) {
        const list = $("simReasons");
        list.querySelectorAll("li.warn").forEach((li) => { if (li.textContent.includes("chover")) li.textContent = "Está a chover, mas com gás a janela fica aberta: o gás é mais perigoso do que a chuva."; });
        const li = document.createElement("li");
        li.className = "warn";
        li.textContent = "Segurança: há gás, por isso a janela fica ABERTA (mesmo a chover) e a ventoinha não liga.";
        list.prepend(li);
    }
};

// O pedido de ajuda dá 3 bipes em casa, para a pessoa saber que foi registado
const baseSosRequestCasa = sosRequest;
sosRequest = async function sosRequestWithBeep(source) {
    if (connectionMode === "demo") casaBeepSince = Date.now();
    return baseSosRequestCasa(source);
};

/* ---------- cenários para a apresentação ---------- */
SCENARIOS.gasLeak = {
    label: "Fuga de gás",
    lux: 300, rain: true, motion: true,
    before: (state) => {
        state.windows[0] = "closed";
        casaGasDetected = true;
        casaGas.badSince = Date.now() - GAS_CONFIRM_MS;   // já passou o tempo de confirmação
    }
};
SCENARIOS.emptyTank = {
    label: "Depósito vazio",
    lux: 400, rain: false, motion: true,
    before: (state) => {
        casaGasDetected = false;
        state.waterLevelPercent = 8;
        state.faucetOn = true;
        faucetDemoStopsAt = Date.now() + 60000;
        casaWater.badSince = Date.now() - WATER_CONFIRM_MS;
    }
};
SCENARIOS.gateOpen = {
    label: "Portão esquecido aberto",
    lux: 500, rain: false, motion: false,
    before: (state) => {
        casaGasDetected = false;
        const minutes = Number.isInteger(houseSettings.gateAutoCloseMin) && houseSettings.gateAutoCloseMin > 0 ? houseSettings.gateAutoCloseMin : 3;
        state.gate = "open";
        casaGateOpenedAt = Date.now() - minutes * 60000 + 4000;   // fecha daqui a 4 s
    }
};

const baseApplyScenarioCasa = applyScenario;
applyScenario = async function applyScenarioWithCasa(key) {
    if (connectionMode === "demo" && key !== "gasLeak") casaGasDetected = false;
    if (connectionMode === "demo" && key !== "emptyTank" && demoState.waterLevelPercent < WATER_MIN_PERCENT) demoState.waterLevelPercent = 72;
    const result = await baseApplyScenarioCasa(key);
    casaTick();
    return result;
};

/* ---------- arranque ---------- */
$("silenceButton").addEventListener("click", () => silenceAlarm("aplicação"));
$("heroSilence").addEventListener("click", () => silenceAlarm("aplicação"));
$("simGas").addEventListener("change", readSimulatorInputs);
$("simWater").addEventListener("input", readSimulatorInputs);
window.setInterval(casaTick, 1000);
window.setInterval(() => { casaLcdPage += 1; renderCasa(connectionMode === "demo" ? demoState : currentState); }, 3000);
renderCasa(connectionMode === "demo" ? demoState : currentState);
