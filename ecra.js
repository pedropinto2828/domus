/* DOMUS+ — Ecrã da casa (LCD 16×2), igual ao da maquete.
 *
 * Na maquete, o ecrã LCD mostra de 3 em 3 segundos a temperatura, a janela e o estore,
 * o portão e o modo. Quando a casa faz alguma coisa sozinha (fecha a janela por causa da
 * chuva, liga a ventoinha, dá um lembrete ou recebe um pedido de ajuda), mostra durante
 * 10 segundos uma mensagem curta: assim a pessoa que vive na casa percebe o que aconteceu
 * sem precisar do telemóvel. Este ficheiro faz o mesmo no site (funções lcdFold e LcdNote
 * do casa.h no firmware). Com a ESP32 ligada, mostra a mensagem que a placa envia (lcdNote).
 */
const HOUSE_SCREEN_NOTE_MS = 10000;
const houseScreen = { line1: "", line2: "", until: 0, page: 0, lastPage: 0 };

// Como o ecrã não tem acentos: "Ação" -> "Acao"; corta em 16 letras
function lcdFold(text) {
    return String(text || "")
        .normalize("NFD").replace(/[̀-ͯ]/g, "")   // tira os acentos
        .replace(/°/g, "")
        .replace(/[^\x20-\x7E]/g, "")                        // tira emojis e outros símbolos
        .slice(0, 16);
}

function houseScreenNote(line1, line2) {
    houseScreen.line1 = lcdFold(line1);
    houseScreen.line2 = lcdFold(line2);
    houseScreen.until = Date.now() + HOUSE_SCREEN_NOTE_MS;
    renderHouseScreen();
}

// As três páginas normais do ecrã (como updateLcd() no firmware)
function houseScreenPage(state, page) {
    const temp = (value) => (Number.isFinite(value) ? `${value.toFixed(1)} C` : "--");
    const windows = state.windows || [];
    const word = (value, open, closed) => (value === "open" ? open : value === "closed" ? closed : "?");
    if (page === 0) return [`Dentro ${temp(state.temperatureC)}`, `Fora   ${temp(state.temperatureOutC)}`];
    if (page === 1) return [`Janela: ${word(windows[0], "aberta", "fechada")}`, `Estore: ${word(windows[1], "em cima", "em baixo")}`];
    const mode = { eco: "ECO", night: "Noite", away: "Ausente" }[state.activeMode] || "Automatico";
    return [`Portao: ${word(state.gate || windows[2], "aberto", "fechado")}`, `Modo ${mode}`];
}

function houseScreenLines() {
    const state = connectionMode === "esp32" && currentState ? currentState : demoState;
    if (state.gasAlarm === true) return ["ALARME DE GAS!", "Janela aberta"];
    if (connectionMode === "esp32" && typeof state.lcdNote === "string" && state.lcdNote.trim()) {
        const [line1 = "", line2 = ""] = state.lcdNote.split("\n");   // a ESP32 separa as linhas com "\n"
        return [lcdFold(line1), lcdFold(line2)];
    }
    if (connectionMode !== "esp32" && Date.now() < houseScreen.until) return [houseScreen.line1, houseScreen.line2];
    if (Date.now() - houseScreen.lastPage >= 3000) {
        houseScreen.page = (houseScreen.page + 1) % 3;
        houseScreen.lastPage = Date.now();
    }
    return houseScreenPage(state, houseScreen.page).map(lcdFold);
}

function renderHouseScreen() {
    const one = document.getElementById("houseLcd1");
    const two = document.getElementById("houseLcd2");
    if (!one || !two) return;
    const [line1, line2] = houseScreenLines();
    one.textContent = line1.padEnd(16, " ");
    two.textContent = line2.padEnd(16, " ");
}

// Quando o simulador faz alguma coisa sozinho, o ecrã mostra-o (como lcdNote() no firmware)
const baseSimApplyScreen = simApply;
simApply = function simApplyScreen(device, value, source, reason) {
    const changed = baseSimApplyScreen(device, value, source, reason);
    if (!changed) return changed;
    const what = device === "window1" ? (value ? "abri a janela" : "fechei a janela")
        : device === "window2" ? (value ? "subi o estore" : "desci o estore")
        : device === "fan" ? (value ? "ventoinha ligada" : "ventoinha parada") : "";
    if (!what) return changed;
    if (source === "segurança" && device === "window1") houseScreenNote("Chuva:", what);
    else if (source === "previsão do tempo") houseScreenNote("Previsao:", what);
    else if (source === "gestão térmica") houseScreenNote("Gestao termica:", what);
    return changed;
};

window.setInterval(renderHouseScreen, 1000);
renderHouseScreen();
