/* DOMUS+ — página Planos: os três planos mensais (Essencial, Conforto e Total) e o kit.
 * É só uma página para mostrar a ideia de produto: nenhum pagamento é feito. */
function setPlansPeriod(period) {
    document.querySelectorAll(".plans-period-btn").forEach((button) => {
        const active = button.dataset.period === period;
        button.classList.toggle("active", active);
        button.setAttribute("aria-checked", String(active));
    });
    // Cada preço guarda o valor por mês e por ano (10 meses: 2 grátis)
    document.querySelectorAll(".plan-price [data-month]").forEach((element) => {
        element.textContent = element.dataset[period];
    });
}

document.querySelectorAll(".plans-period-btn").forEach((button) => {
    button.addEventListener("click", () => setPlansPeriod(button.dataset.period));
});
document.querySelectorAll("[data-choose-plan]").forEach((button) => {
    button.addEventListener("click", () => {
        showToast(`Plano ${button.dataset.choosePlan}: isto é uma demonstração, nenhum pagamento é feito.`);
    });
});
