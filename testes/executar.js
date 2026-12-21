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
