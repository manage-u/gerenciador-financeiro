// Testes de fumaça do Meu caixa (Playwright). Uso: node testes/executar.js
// Sobe um servidor local com o index.html da raiz e roda os cenários abaixo.
const { chromium, devices } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');

const PORTA = 8797;
const RAIZ = path.join(__dirname, '..');
const TELAS = ['geral','contas','cartoes','gastos','hist','plano','dividas','calc','rend','investir','horizonte','config','sobre','escrever'];
const resultados = [];
const ok = (nome, cond, extra='') => { resultados.push({ nome, passou: !!cond, extra }); };

async function novaPagina(b, vp) {
  const p = await (await b.newContext(vp)).newPage();
  p.erros = [];
  p.on('pageerror', e => p.erros.push(e.message));
  return p;
}
async function preparar(p, extra='') {
  await p.goto(`http://127.0.0.1:${PORTA}/index.html#geral`, { waitUntil: 'load' });
  await p.evaluate(() => localStorage.clear());
  await p.reload({ waitUntil: 'load' });
  await p.evaluate(e => { S.boas = true; S.conta = 3000; S.renda = 5000; S.vari = 900; S.guardado = 8000; S.rend = 10; eval(e); render(); }, extra);
}

(async () => {
  const srv = spawn('python3', ['-m', 'http.server', String(PORTA)], { cwd: RAIZ, stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 800));
  const b = await chromium.launch();
  try {
    // 1. Todas as telas abrem sem erro, no celular e no desktop, sem rolagem horizontal
    for (const [nome, vp] of [['celular', devices['iPhone 13']], ['desktop', { viewport: { width: 1366, height: 800 } }]]) {
      const p = await novaPagina(b, vp);
      await preparar(p);
      for (const t of TELAS) { await p.evaluate(x => { location.hash = x; }, t); await p.waitForTimeout(150); }
      const sobra = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      ok(`telas sem erro (${nome})`, p.erros.length === 0, p.erros.join(' | '));
      ok(`sem rolagem horizontal (${nome})`, sobra === 0, `sobra ${sobra}px`);
      await p.close();
    }

    // 2. Horizonte: rótulos novos e média dos últimos 3 meses
    {
      const p = await novaPagina(b, devices['iPhone 13']);
      await preparar(p);
      await p.evaluate(() => { location.hash = 'horizonte'; });
      await p.waitForTimeout(300);
      const txt = await p.evaluate(() => document.body.innerText);
      ok('horizonte: rótulo de patrimônio com mês/ano', /patrimônio em [a-zç]{3}\/\d{4}/i.test(txt));
      ok('horizonte: rótulo "Só a conta" removido', !txt.includes('Só a conta'));
      ok('horizonte: sugestão de média presente', txt.includes('Média dos últimos 3 meses'));
      await p.close();
    }

    // 3. Card "Em conta" mostra valor formatado em R$
    {
      const p = await novaPagina(b, devices['iPhone 13']);
      await preparar(p);
      await p.evaluate(() => { location.hash = 'geral'; });
      await p.waitForTimeout(200);
      const f = await p.evaluate(() => (document.querySelector('.sv-big .sv-cur') || {}).textContent || '');
      ok('"Em conta" formatado em R$', /R\$/.test(f), `texto: "${f}"`);
      await p.close();
    }

    // 3b. Saldo com centavos não mostra ruído de ponto flutuante
    {
      const p = await novaPagina(b, devices['iPhone 13']);
      await preparar(p, `S.conta=0.1+0.88`);
      await p.evaluate(() => { location.hash = 'geral'; });
      await p.waitForTimeout(150);
      const v = await p.evaluate(() => document.querySelector('input[data-on-change="h11"]').value);
      ok('campo "Em conta" sem ruído de ponto flutuante', v === '0,98', `valor: "${v}"`);
      await p.close();
    }

    // 3c. Digitar no número grande aceita milhar e vírgula (formato brasileiro)
    {
      const p = await novaPagina(b, devices['iPhone 13']);
      await preparar(p);
      await p.evaluate(() => { location.hash = 'geral'; });
      await p.waitForTimeout(150);
      await p.evaluate(() => { const i = document.querySelector('input[data-on-change="h11"]'); i.value = '1.234,56'; i.dispatchEvent(new Event('change', { bubbles: true })); });
      await p.waitForTimeout(150);
      const c = await p.evaluate(() => S.conta);
      ok('digitar "1.234,56" no saldo grava 1234.56', c === 1234.56, `S.conta: ${c}`);
      await p.close();
    }

    // 4. Barra inferior: rótulos não cortados com fonte maior (simulada em 135%)
    for (const foco of [[], ['mes'], ['planejar'], ['invest']]) {
      const p = await novaPagina(b, devices['iPhone 13']);
      await preparar(p, `S.foco=${JSON.stringify(foco)}`);
      await p.addStyleTag({ content: '#nv button{font-size:14.85px!important}' });
      await p.waitForTimeout(150);
      const cortados = await p.evaluate(() => [...document.querySelectorAll('#nv button')].filter(el => {
        const rg = document.createRange(); rg.selectNodeContents(el);
        const t = rg.getBoundingClientRect(), bx = el.getBoundingClientRect();
        return el.scrollWidth > el.clientWidth + 1 || t.right > bx.right + 1 || t.left < bx.left - 1;
      }).map(el => el.innerText.trim()));
      ok(`barra inferior sem corte com foco ${JSON.stringify(foco)}`, cortados.length === 0, cortados.join(', '));
      await p.close();
    }

    // 5. Excluir lançamento pede confirmação e cria cópia antes de apagar
    {
      const p = await novaPagina(b, devices['iPhone 13']);
      await preparar(p, `S.tx=[{id:'t1',data:new Date().toISOString().slice(0,10),valor:50,cat:'Outros',desc:'Teste'}]`);
      await p.evaluate(() => { location.hash = 'gastos'; });
      await p.waitForTimeout(200);
      const antes = await p.evaluate(() => S.tx.length);
      await p.evaluate(() => { const bt = document.querySelector('[data-on-click="h42"]'); if (bt) bt.click(); });
      await p.waitForTimeout(200);
      const pediu = await p.evaluate(() => !!document.querySelector('.md'));
      ok('excluir lançamento pede confirmação', pediu);
      const naoApagouAinda = await p.evaluate(() => S.tx.length) === antes;
      ok('lançamento não some antes de confirmar', naoApagouAinda);
      await p.evaluate(() => { const ok = document.querySelector('.md [data-ok]'); if (ok) ok.click(); });
      await p.waitForTimeout(400);
      const apagou = await p.evaluate(() => S.tx.length);
      ok('lançamento sai após confirmar', apagou === antes - 1, `antes ${antes}, depois ${apagou}`);
      await p.close();
    }

    // 7. Início: foco sem "mês" esconde o card de gastos por categoria
    {
      const p = await novaPagina(b, devices['iPhone 13']);
      await preparar(p, `S.foco=['cartoes']`);
      await p.evaluate(() => { location.hash = 'geral'; });
      await p.waitForTimeout(200);
      const temCategoria = await p.evaluate(() => document.body.innerText.toLowerCase().includes('para onde foi o mês'));
      ok('Início com foco em cartões esconde "Para onde foi o mês"', !temCategoria);
      await p.close();
    }

    // 8. Cada foco mostra o card certo no Início
    for (const [foco, titulo, presente] of [
      [['cartoes'], 'Faturas em aberto', true],
      [['planejar'], 'Dívidas e metas', true],
      [['invest'], 'Reserva e rendimento', true],
      [['mes'], 'Mês a mês', true],
      [['invest'], 'Faturas em aberto', false],
    ]) {
      const p = await novaPagina(b, devices['iPhone 13']);
      await preparar(p, `S.foco=${JSON.stringify(foco)}`);
      await p.evaluate(() => { location.hash = 'geral'; });
      await p.waitForTimeout(150);
      const tem = await p.evaluate(t => document.body.innerText.toLowerCase().includes(t.toLowerCase()), titulo);
      ok(`foco ${JSON.stringify(foco)} ${presente ? 'mostra' : 'não mostra'} "${titulo}"`, tem === presente);
      ok(`foco ${JSON.stringify(foco)} sem erro de página`, p.erros.length === 0, p.erros.join(' | '));
      await p.close();
    }

    // 9. Avisos: botão aparece em Ajustes e envia aviso de orçamento estourado uma vez por dia
    {
      const ctx = await b.newContext({ ...devices['iPhone 13'], permissions: ['notifications'] });
      await ctx.addInitScript(() => { Object.defineProperty(Notification, 'permission', { get: () => 'granted' }); });
      const p = await ctx.newPage();
      p.erros = []; p.on('pageerror', e => p.erros.push(e.message));
      await p.goto(`http://127.0.0.1:${PORTA}/index.html#geral`, { waitUntil: 'load' });
      await p.evaluate(() => localStorage.clear());
      await p.reload({ waitUntil: 'load' });
      await p.evaluate(() => {
        S.boas = true; S.avisos = true;
        const cat = S.cats[0].n;
        S.orc[cat] = 100;
        S.tx = [{ id: 'x1', data: new Date().toISOString().slice(0, 10), valor: 500, cat, desc: 'Teste' }];
        save(); render();
      });
      await p.waitForTimeout(200);
      await p.evaluate(() => { location.hash = 'config'; });
      await p.waitForTimeout(200);
      const txt = await p.evaluate(() => document.body.innerText.toLowerCase());
      ok('Ajustes mostra o card de avisos', txt.includes('avisos'));
      const enviou = await p.evaluate(async () => {
        await navigator.serviceWorker.ready.catch(() => {});
        enviarAvisos();
        await new Promise(r => setTimeout(r, 400));
        return localStorage.getItem('gf-avisos-enviados') || '';
      });
      ok('aviso de orçamento estourado é registrado como enviado', /"o-/.test(enviou), `registro: ${enviou}`);
      await p.evaluate(() => enviarAvisos());
      await p.waitForTimeout(300);
      const cont = await p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('gf-avisos-enviados') || '{}')).length);
      ok('mesmo aviso não é enviado de novo no mesmo dia', cont === 1, `registros: ${cont}`);
      ok('avisos sem erro de página', p.erros.length === 0, p.erros.join(' | '));
      await ctx.close();
    }

    // 5a. Fatura parcial: despesa pela data da compra, uma vez; caixa pela data de cada pagamento
    {
      const p = await novaPagina(b, devices['iPhone 13']);
      await preparar(p);
      const r = await p.evaluate(() => {
        S.cards = [{ id: 'cC', nome: 'Comp', fecha: 1, venc: 10 }];
        S.installments = [{ id: 'iC', cardId: 'cC', cardName: 'Comp', descricao: 'Parcelado', total: 900, parcelas: 3, valorParcela: 300, data: '2026-09-10', cat: S.cats[0].n, paid: {} }];
        S.conta = 3000; S.faturasPagas = {}; S.tx = []; save(); render();
        const k = invoiceList()[0].key;
        payFat(k, 100); payFat(k, 200);
        const fat = S.tx.filter(t => t.fatura === k);
        return { soma: Math.round(fat.reduce((a, t) => a + t.valor, 0) * 100) / 100, datas: fat.map(t => t.data), conta: S.conta, pgs: S.faturasPagas[k].pgs.map(q => q.valor), total: S.faturasPagas[k].valor };
      });
      ok('despesa da fatura registrada uma vez, sem repetir a cada pagamento', r.soma === 300, JSON.stringify(r));
      ok('despesa cai no mês da compra, não no dia do pagamento', r.datas.every(d => d.slice(0, 7) === '2026-09'), JSON.stringify(r.datas));
      ok('cada pagamento fica registrado no caixa', r.pgs.length === 2 && r.pgs[0] === 100 && r.pgs[1] === 200 && r.conta === 2700, JSON.stringify(r));
      await p.close();
    }

    // 5c. Obrigação atrasada há muito tempo continua na projeção até ser paga
    {
      const p = await novaPagina(b, devices['iPhone 13']);
      await preparar(p);
      const r = await p.evaluate(() => {
        const antes = dPlus(-40), antesIso = iso(antes);
        S.bills = [{ id: 'bAtr', nome: 'Antiga', valor: 500, data: antesIso, rec: 0, cat: 'Outros' }];
        S.debts = []; save(); render();
        const lista = opens(dPlus(30)).filter(o => o.b.id === 'bAtr');
        S.bills[0].paid = { [mk(antesIso)]: 'x' };
        const depois = opens(dPlus(30)).filter(o => o.b.id === 'bAtr').length;
        return { achou: lista.length, data: antesIso, depoisDePagar: depois };
      });
      ok('conta vencida há 40 dias continua na projeção', r.achou === 1, JSON.stringify(r));
      ok('conta atrasada sai da lista quando é paga', r.depoisDePagar === 0, JSON.stringify(r));
      ok('sem erro de página nas obrigações atrasadas', p.erros.length === 0, p.erros.join(' | '));
      await p.close();
    }

    // 5d. Financiamento com vencimento no dia 31 mantém o dia original
    {
      const p = await novaPagina(b, devices['iPhone 13']);
      await preparar(p);
      const r = await p.evaluate(() => {
        S.debts = [{ id: 'dF', nome: 'Financ', tipo: 'financ', saldo: 50000, taxa: 1.5, parcela: 1000, pagas: {}, desde: '2025-11-01', saldoEm: '2025-12-31', venc: 31, proxVenc: '2026-01-31', parcRest: 5, parcOrig: 5, valorOrig: 0, cet: null, antec: 0 }];
        save(); render();
        const datas = [];
        const d = () => S.debts[0];
        datas.push(d().proxVenc);
        payDivida('dF', '2026-01'); datas.push(d().proxVenc);
        payDivida('dF', '2026-02'); datas.push(d().proxVenc);
        payDivida('dF', '2026-03'); datas.push(d().proxVenc);
        return { datas, venc: d().venc };
      });
      ok('dia 31 volta para 31 depois de fevereiro', r.datas[1] === '2026-02-28' && r.datas[2] === '2026-03-31' && r.datas[3] === '2026-04-30', JSON.stringify(r));
      ok('dia original do vencimento é preservado', r.venc === 31, JSON.stringify(r));
      ok('sem erro de página no financiamento', p.erros.length === 0, p.erros.join(' | '));
      await p.close();
    }

    // 5e. Desfazer pagamento antigo de dívida não restaura saldo sobre pagamentos posteriores
    {
      const p = await novaPagina(b, devices['iPhone 13']);
      await preparar(p);
      const r = await p.evaluate(() => {
        S.debts = [{ id: 'dG', nome: 'Cheque', tipo: 'cheque', saldo: 1000, taxa: 0, parcela: 200, pagas: {}, desde: '2026-01-01', venc: 10 }];
        S.tx = []; S.conta = 5000; save(); render();
        payDivida('dG', '2026-01'); const tx1 = S.tx[0].id; const saldo1 = S.debts[0].saldo;
        payDivida('dG', '2026-02');
        const antes = S.debts[0].saldo;
        delTx(tx1);
        const aposRecusa = { saldo: S.debts[0].saldo, pagas: Object.keys(S.debts[0].pagas).length, conta: S.conta };
        return { saldo1, antes, aposRecusa };
      });
      ok('desfazer pagamento antigo é recusado quando há pagamento posterior', r.aposRecusa.saldo === r.antes && r.aposRecusa.pagas === 2, JSON.stringify(r));
      ok('sem erro de página no desfazer de dívida', p.erros.length === 0, p.erros.join(' | '));
      await p.close();
    }

    // 5f. Renda: média sem extras sem vale nem 13º; contrato usa o valor cadastrado; E se usa o cenário ativo
    {
      const p = await novaPagina(b, devices['iPhone 13']);
      await preparar(p);
      const r = await p.evaluate(() => {
        const ms = []; const h = P(T);
        for (let i = 1; i <= 12; i++) ms.push(mk(iso(new Date(h.getFullYear(), h.getMonth() - i, 1))));
        S.incomes = [];
        ms.forEach(m => { S.incomes.push({ id: uid(), mes: m, tipo: 'salario', valor: 1000, obs: '' }, { id: uid(), mes: m, tipo: 'vale', valor: 300, obs: '' }); });
        S.incomes.push({ id: uid(), mes: ms[0], tipo: 'dec', valor: 1000, obs: '' });
        setCenario('conservador', 'm', 'sem_extra');
        const semExtra = rendaCen('conservador');
        setCenario('otimista', 'm', 'contrato'); setCenario('otimista', 'v', 1500);
        const contrato = rendaCen('otimista');
        WI.r = 0; WI.v = 0; WI.a = 0;
        const eseHTML = whatIfCard();
        const mDif = /Diferença<\/label><b[^>]*>([^<]*)</.exec(eseHTML);
        return { semExtra, contrato, dif: mDif ? mDif[1] : null, rot: RT.dec };
      });
      ok('média sem extras ignora vale e 13º', r.semExtra === 1000, JSON.stringify(r));
      ok('contrato usa o salário contratual cadastrado', r.contrato === 1500, JSON.stringify(r));
      ok('13º tem nome próprio', r.rot === '13º salário', JSON.stringify(r));
      ok('E se sem alteração mostra diferença zero', r.dif && /0/.test(r.dif) && !/[1-9]/.test(r.dif), JSON.stringify(r));
      ok('sem erro de página na renda', p.erros.length === 0, p.erros.join(' | '));
      await p.close();
    }

    // 5g. Meta: a previsão só chega ao alvo quando o valor LÍQUIDO (com IR) chega ao alvo
    {
      const p = await novaPagina(b, devices['iPhone 13']);
      await preparar(p);
      const r = await p.evaluate(() => {
        S.cdi = 14.5; S.cdb = 100;
        const m = { id: 'mT', nome: 'Teste', alvo: 100000, atual: 0, aporteMensal: 500 };
        const pj = projMeta(m);
        const esta = pj.ok ? pj.investido + pj.liq : 0;
        const lab = (() => { S.metas = [{ ...m, prazo: '2020-01-01' }]; save(); location.hash = 'plano'; render(); return document.body.innerText.toLowerCase().includes('passa do prazo'); })();
        return { n: pj.n, investido: pj.investido, liq: pj.liq, esta, alvo: m.alvo, lab };
      });
      ok('meta de R$ 100 mil: valor líquido previsto chega ao alvo', r.esta >= r.alvo - 0.5 && r.esta < r.alvo + 1000, JSON.stringify(r));
      ok('status de meta fora do prazo projetado aparece', r.lab === true, JSON.stringify(r));
      ok('sem erro de página nas metas', p.erros.length === 0, p.erros.join(' | '));
      await p.close();
    }

    // 5h. Aporte necessário para cumprir o prazo: mínimo que chega ao alvo líquido, e nada abaixo
    {
      const p = await novaPagina(b, devices['iPhone 13']);
      await preparar(p);
      const r = await p.evaluate(() => {
        S.cdi = 14.5; S.cdb = 100;
        const prazo = addMes(T, 96);
        const m = { id: 'mR', nome: 'Inverso', alvo: 100000, atual: 0, prazo };
        const req = aporteParaPrazo(m);
        const rate = Math.pow(1 + S.cdi / 100 * S.cdb / 100, 1 / 12) - 1;
        const n = mRest(prazo);
        return { req, n, ok: liquidoEm(n, req, 0, rate).net >= 100000, abaixo: liquidoEm(n, req - 1, 0, rate).net < 100000, sem: aporteParaPrazo({ alvo: 1, atual: 0 }) };
      });
      ok('aporte necessário para 96 meses fica perto de R$ 622', r.n === 96 && r.req > 615 && r.req < 630, JSON.stringify(r));
      ok('aporte necessário é o mínimo que chega ao alvo', r.ok && r.abaixo, JSON.stringify(r));
      ok('sem prazo não há aporte necessário', r.sem === null, JSON.stringify(r));
      ok('sem erro de página no aporte necessário', p.erros.length === 0, p.erros.join(' | '));
      await p.close();
    }

    // 5i. Déficit antes do próximo recebimento: mostrado como problema real, não como "renda infinita"
    {
      const p = await novaPagina(b, devices['iPhone 13']);
      await preparar(p);
      const r = await p.evaluate(() => {
        S.dia = 5; S.renda = 0; S.vari = 0; S.aporte = 0; S.guardado = 0; S.conta = 0; S.incomes = []; S.moves = [];
        S.bills = [{ id: 'bDef', nome: 'Cartão', valor: 2543.57, data: iso(dPlus(2)), rec: 0, cat: 'Outros' }];
        save(); render();
        const end = hzFim();
        const def = deficitAteReceita(end);
        const html = rendaMinimaCard(end);
        return { def, txt: /Déficit de R\$\s+2\.543,57/.test(html) };
      });
      ok('déficit antes do recebimento é calculado sem depender da renda', r.def === 2543.57, JSON.stringify(r));
      ok('o card mostra o déficit antes do recebimento', r.txt === true, JSON.stringify(r));
      ok('sem erro de página no déficit', p.erros.length === 0, p.erros.join(' | '));
      await p.close();
    }

    // 5j. Simulador de amortização extraordinária
    {
      const p = await novaPagina(b, devices['iPhone 13']);
      await preparar(p);
      const r = await p.evaluate(() => {
        const d = { id: 'dA', nome: 'Cheque', tipo: 'cheque', saldo: 10000, taxa: 2, parcela: 1000, pagas: {}, desde: T, venc: 10 };
        const base = amortSim(10000, 0.02, 1000, 0, 0);
        const ref = dsim([d], 0, 'min');
        const mensal = amortSim(10000, 0.02, 1000, 0, 500);
        const unico = amortSim(10000, 0.02, 1000, 3000, 0);
        const naoCobre = amortSim(10000, 0.05, 400, 0, 0);
        const naoCobreComExtra = amortSim(10000, 0.05, 400, 0, 800);
        S.debts = [d]; AM.d = 'dA'; AM.u = 3000; AM.m = 500; save(); location.hash = 'calc'; CT = 'amort'; render();
        const txt = document.body.innerText.toLowerCase();
        return { base: { m: base.m, j: Math.round(base.j * 100) / 100 }, ref: { m: ref.m, j: Math.round(ref.j * 100) / 100 }, mensal: { m: mensal.m, j: mensal.j, ok: mensal.ok }, unico: { m: unico.m, j: unico.j, ok: unico.ok }, naoCobre: naoCobre.ok, naoCobreComExtra: naoCobreComExtra.ok, card: txt.includes('amortização extraordinária') && txt.includes('economia') };
      });
      ok('motor bate com o cálculo atual sem extra', r.base.m === r.ref.m && Math.abs(r.base.j - r.ref.j) < 0.05, JSON.stringify(r));
      ok('aporte mensal extra reduz prazo e juros', r.mensal.ok && r.mensal.m < r.base.m && r.mensal.j < r.base.j, JSON.stringify(r));
      ok('valor extra único reduz prazo e juros', r.unico.ok && r.unico.m < r.base.m && r.unico.j < r.base.j, JSON.stringify(r));
      ok('parcela que não cobre os juros é tratada sem travar', r.naoCobre === false && r.naoCobreComExtra === true, JSON.stringify(r));
      ok('simulador de amortização aparece na calculadora', r.card === true, JSON.stringify(r));
      ok('sem erro de página no simulador', p.erros.length === 0, p.erros.join(' | '));
      await p.close();
    }

    // 5k. Calculadoras: abas, financiamento, à vista x parcelado, metas, reserva e nova parcela
    {
      const p = await novaPagina(b, devices['iPhone 13']);
      await preparar(p);
      const r = await p.evaluate(() => {
        S.cdi = 14.5; S.cdb = 100; S.renda = 3000; S.vari = 1000; S.conta = 2000; S.guardado = 6000;
        S.debts = []; S.bills = []; S.incomes = []; S.installments = []; S.cards = [];
        save(); location.hash = 'calc';
        const tabs = CT_LIST.length;
        const out = {};
        for (const k of ['fin', 'metas', 'reserva', 'avista', 'renda', 'compra', 'disp', 'quit']) { CT = k; render(); out[k] = document.body.innerText.length; }
        CT = 'fin'; CI.fBem = '10000'; CI.fEnt = '2000'; CI.fJ = '2'; CI.fN = '24'; render();
        out.finTxt = document.body.innerText.toLowerCase().includes('custo além do preço');
        CT = 'reserva'; CI.rRes = '6000'; CI.rGasto = '1000'; render();
        out.resOk = document.body.innerText.includes('6,0 meses');
        CT = 'metas'; CI.mAlvo = '12000'; CI.mAtual = '0'; CI.mMeses = '12'; render();
        out.metaTxt = document.body.innerText.toLowerCase().includes('aporte mensal');
        CT = 'avista'; CI.aVista = '1000'; CI.aN = '10'; CI.aPm = '110'; render();
        out.avVeredito = document.body.innerText.includes('Pagar à vista vale mais');
        CT = 'compra'; CI.pV = '1000000'; CI.pN = '3'; render();
        out.naoCabe = document.body.innerText.includes('Não cabe');
        CT = 'compra'; CI.pV = '100'; CI.pN = '3'; render();
        out.cabe = document.body.innerText.includes('Cabe.');
        location.hash = 'dividas'; render();
        out.dividasSemAmort = !document.body.innerText.toLowerCase().includes('amortização extraordinária');
        return { tabs, out };
      });
      ok('nove calculadoras nas abas', r.tabs === 9, JSON.stringify(r));
      ok('financiamento mostra o custo além do preço', r.out.finTxt === true, JSON.stringify(r));
      ok('reserva calcula meses de autonomia', r.out.resOk === true, JSON.stringify(r));
      ok('metas mostram o aporte mensal', r.out.metaTxt === true, JSON.stringify(r));
      ok('à vista x parcelado indica o melhor caminho', r.out.avVeredito === true, JSON.stringify(r));
      ok('nova parcela que não cabe é sinalizada', r.out.naoCabe === true, JSON.stringify(r));
      ok('nova parcela que cabe é aprovada', r.out.cabe === true, JSON.stringify(r));
      ok('amortização saiu da tela de dívidas', r.out.dividasSemAmort === true, JSON.stringify(r));
      ok('sem erro de página nas calculadoras', p.erros.length === 0, p.erros.join(' | '));
      await p.close();
    }

    // 5b. Pagamento parcial e adiantado de fatura de cartão
    {
      const p = await novaPagina(b, devices['iPhone 13']);
      await preparar(p);
      const r = await p.evaluate(() => {
        S.cards = [{ id: 'cT', nome: 'Teste', fecha: 1, venc: 10 }];
        S.installments = [{ id: 'iT', cardId: 'cT', cardName: 'Teste', descricao: 'Compra', total: 1000, parcelas: 1, valorParcela: 1000, data: T, cat: S.cats[0].n, paid: {} }];
        S.conta = 3000; S.faturasPagas = {}; save(); render();
        const v = invoiceList()[0];
        const k = v.key;
        payFat(k, 400);
        const a = { conta: S.conta, rec: S.faturasPagas[k] && S.faturasPagas[k].valor, resta: invoiceList()[0].resta, quit: invoiceList()[0].quit };
        payFat(k, 1000);
        const excedeu = S.faturasPagas[k] && S.faturasPagas[k].valor;
        payFat(k, 600);
        const b2 = { conta: S.conta, rec: S.faturasPagas[k] && S.faturasPagas[k].valor, quit: invoiceList()[0].quit, status: stOf(invoiceList()[0]) };
        delTx(S.tx.find(t => t.fatura === k).id);
        const c = { conta: S.conta, rec: S.faturasPagas[k], txs: S.tx.length };
        return { a, excedeu, b2, c };
      });
      ok('pagamento parcial reduz o restante e debita a conta', r.a.conta === 2600 && r.a.rec === 400 && r.a.resta === 600 && !r.a.quit, JSON.stringify(r.a));
      ok('pagamento acima do restante é recusado', r.excedeu === 400, JSON.stringify(r.excedeu));
      ok('quitar o restante marca a fatura como paga', r.b2.quit === true && r.b2.rec === 1000 && r.b2.status === 'paga' && r.b2.conta === 2000, JSON.stringify(r.b2));
      ok('desfazer restaura a conta e remove o pagamento', r.c.conta === 3000 && !r.c.rec && r.c.txs === 0, JSON.stringify(r.c));
      ok('pagamento parcial sem erro de página', p.erros.length === 0, p.erros.join(' | '));
      await p.close();
    }

    // 5c. Limite do cartão: usado e disponível
    {
      const p = await novaPagina(b, devices['iPhone 13']);
      await preparar(p);
      const r = await p.evaluate(() => {
        S.cards = [{ id: 'cL', nome: 'Limite', fecha: 1, venc: 10, limite: 2000 }];
        S.installments = [{ id: 'iL', cardId: 'cL', cardName: 'Limite', descricao: 'Compra', total: 500, parcelas: 1, valorParcela: 500, data: T, cat: S.cats[0].n, paid: {} }];
        S.faturasPagas = {}; save(); render();
        const card = () => S.cards[0];
        const html1 = ccDetHTML(card());
        const livre1 = /Disponível R\$\s1\.500,00/.test(html1);
        S.installments.push({ id: 'iL2', cardId: 'cL', cardName: 'Limite', descricao: 'Outra', total: 600, parcelas: 2, valorParcela: 300, data: T, cat: S.cats[0].n, paid: {} });
        const livre2 = /Disponível R\$\s900,00/.test(ccDetHTML(card()));
        const k = invoiceList().find(v => v.cardId === 'cL').key;
        payFat(k, 300);
        const livre3 = /Disponível R\$\s1\.200,00/.test(ccDetHTML(card()));
        S.cards[0].limite = 500;
        const estour = /Estourado em R\$\s[\d.,]+/.test(ccDetHTML(card()));
        return { livre1, livre2, livre3, estour };
      });
      ok('limite: disponível = limite − usado', r.livre1, JSON.stringify(r));
      ok('limite: nova parcela reduz o disponível', r.livre2);
      ok('limite: pagamento devolve o disponível', r.livre3);
      ok('limite: estouro é sinalizado', r.estour);
      const alerta = await p.evaluate(() => { S.cards = [{ id: 'cL', nome: 'Limite', fecha: 1, venc: 10, limite: 2000 }]; S.installments = [{ id: 'iA', cardId: 'cL', cardName: 'Limite', descricao: 'Compra', total: 1700, parcelas: 1, valorParcela: 1700, data: T, cat: S.cats[0].n, paid: {} }]; S.faturasPagas = {}; save(); render(); return { txt: ccDetHTML(S.cards[0]).includes('Atenção: 85%'), aviso: avisosDoDia().some(a => a.t === 'Limite do cartão') }; });
      ok('limite: alerta visível a partir de 80% usado', alerta.txt, JSON.stringify(alerta));
      ok('limite: alerta entra nos avisos', alerta.aviso);
      ok('limite sem erro de página', p.erros.length === 0, p.erros.join(' | '));
      await p.close();
    }

    // 5d. Metas: previsão automática com CDB
    {
      const p = await novaPagina(b, devices['iPhone 13']);
      await preparar(p);
      const r = await p.evaluate(() => {
        S.cdi = 14.5; S.cdb = 0; S.metas = [{ id: 'mA', nome: 'Viagem', alvo: 1000, atual: 0, aporteMensal: 100 }];
        const semRend = projMeta(S.metas[0]);
        S.metas.push({ id: 'mB', nome: 'Sem aporte', alvo: 1000, atual: 0, aporteMensal: 0 });
        const semAporte = projMeta(S.metas[1]);
        S.cdb = 100; S.metas[0].alvo = 5000; S.metas[0].aporteMensal = 100;
        const comRend = projMeta(S.metas[0]); S.cdb = 0; const semRend50 = projMeta(S.metas[0]); S.cdb = 100;
        S.metas = [{ id: 'mC', nome: 'Pronta', alvo: 500, atual: 600 }];
        const pronta = projMeta(S.metas[0]);
        S.metas = [{ id: 'mD', nome: 'Vista', alvo: 1000, atual: 0, aporteMensal: 100 }]; S.cdb = 100; save(); location.hash = 'plano'; render();
        return { semRend: { n: semRend.n, ok: semRend.ok }, semAporte: { ok: semAporte.ok }, comRend: { n: comRend.n, rend: comRend.rend, liq: comRend.liq, semRend50: semRend50.n }, pronta: { n: pronta.n }, tela: document.body.innerText.toLowerCase().includes('previsão') };
      });
      ok('meta sem rendimento: prazo exato (1000 / 100 = 10 meses)', r.semRend.ok && r.semRend.n === 10, JSON.stringify(r));
      ok('meta sem aporte nem rendimento é sinalizada como inalcançável', r.semAporte.ok === false, JSON.stringify(r));
      ok('meta com CDB leva menos tempo e rende', r.comRend.n < r.comRend.semRend50 && r.comRend.semRend50 === 50 && r.comRend.rend > 0 && r.comRend.liq < r.comRend.rend, JSON.stringify(r));
      ok('meta já alcançada tem previsão zero', r.pronta.n === 0);
      ok('tela de metas mostra a previsão automática', r.tela, JSON.stringify(r));
      ok('metas sem erro de página', p.erros.length === 0, p.erros.join(' | '));
      await p.close();
    }

    // 5e. Metas: editar e excluir
    {
      const p = await novaPagina(b, devices['iPhone 13']);
      await preparar(p);
      const r = await p.evaluate(() => {
        S.metas = [{ id: 'mE', nome: 'Viagem', alvo: 1000, atual: 200 }]; save(); location.hash = 'plano'; render();
        document.getElementById('en' + 'mE').value = 'Viagem Japão';
        document.getElementById('ea' + 'mE').value = '5000';
        document.getElementById('ei' + 'mE').value = '750';
        document.getElementById('ep' + 'mE').value = '2028-06-30';
        editMeta('mE');
        const m = S.metas[0];
        const edit = { nome: m.nome, alvo: m.alvo, atual: m.atual, prazo: m.prazo };
        render();
        document.getElementById('en' + 'mE').value = '';
        let vazio = false;
        try { editMeta('mE'); vazio = S.metas[0].nome === ''; } catch (e) { vazio = false; }
        delMeta('mE');
        return { edit, metas: S.metas.length };
      });
      ok('editar meta atualiza nome, alvo, guardado e prazo', r.edit.nome === 'Viagem Japão' && r.edit.alvo === 5000 && r.edit.atual === 750 && r.edit.prazo === '2028-06-30', JSON.stringify(r));
      ok('excluir meta remove da lista', r.metas === 0, JSON.stringify(r));
      ok('metas sem erro de página', p.erros.length === 0, p.erros.join(' | '));
      await p.close();
    }

    // 6. Versão do app coerente com a aba Versões
    {
      const p = await novaPagina(b, devices['iPhone 13']);
      await preparar(p);
      const ver = await p.evaluate(() => ({ app: VER, ultima: VERS[0].v }));
      ok('versão do app coincide com a primeira entrada de Versões', ver.app === ver.ultima, JSON.stringify(ver));
      await p.close();
    }
  } finally {
    await b.close();
    srv.kill();
  }

  let falhas = 0;
  for (const r of resultados) {
    console.log(`${r.passou ? 'OK   ' : 'FALHA'} ${r.nome}${r.extra && !r.passou ? ' — ' + r.extra : ''}`);
    if (!r.passou) falhas++;
  }
  console.log(`\n${resultados.length - falhas}/${resultados.length} passaram`);
  process.exit(falhas ? 1 : 0);
})();
