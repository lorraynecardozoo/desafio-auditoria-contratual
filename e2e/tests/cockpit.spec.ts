import { expect, test } from '@playwright/test';
import { login, openFinding } from './helpers';

test.describe('Autenticação e sessão', () => {
  test('rota protegida sem sessão redireciona ao login', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/login$/);
  });

  test('credencial inválida mostra mensagem genérica (sem enumerar usuários)', async ({ page }) => {
    await page.goto('/login');
    await page.getByTestId('login-email').fill('auditor.sudeste@demo.local');
    await page.getByTestId('login-password').fill('senha-errada');
    await page.getByTestId('login-submit').click();
    await expect(page.locator('.alert-danger')).toHaveText('E-mail ou senha inválidos.');
    await expect(page).toHaveURL(/\/login$/);
  });

  test('botão de olho mostra e oculta a senha sem perder o valor digitado', async ({ page }) => {
    await page.goto('/login');
    const password = page.getByTestId('login-password');
    const toggle = page.getByTestId('login-password-toggle');
    await password.fill('Demo@2025!');
    await expect(password).toHaveAttribute('type', 'password');
    await expect(toggle).toHaveAccessibleName('Mostrar senha');

    await toggle.click();
    await expect(password).toHaveAttribute('type', 'text');
    await expect(toggle).toHaveAccessibleName('Ocultar senha');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(password).toHaveValue('Demo@2025!');

    await toggle.click();
    await expect(password).toHaveAttribute('type', 'password');
  });

  test('token fica em cookie httpOnly/SameSite=Strict e as respostas trazem CSP com nonce', async ({ page, context }) => {
    await login(page, 'auditor.sudeste@demo.local');
    const cookie = (await context.cookies()).find((c) => c.name === 'auditoria_session');
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe('Strict');
    expect(await page.evaluate(() => document.cookie)).not.toContain('auditoria_session');

    const res = await page.request.get('/');
    expect(res.headers()['content-security-policy']).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
    expect(res.headers()['x-frame-options']).toBe('DENY');
  });
});

test.describe('Isolamento regional (ABAC)', () => {
  test('auditor do Sudeste só vê exceções do Sudeste e recebe 404 ao abrir achado do Sul pela URL', async ({ browser }) => {
    const gestorCtx = await browser.newContext();
    const gestor = await gestorCtx.newPage();
    await login(gestor, 'gestor@demo.local');
    await openFinding(gestor, 'SERVICE_DURING_SUSPENSION');
    await expect(gestor.getByTestId('finding-scope')).toContainText('Sul');
    const sulFindingUrl = gestor.url();
    await gestorCtx.close();

    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await login(page, 'auditor.sudeste@demo.local');
    const regionals = await page.getByTestId('finding-row').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-regional')));
    expect(regionals.length).toBeGreaterThan(0);
    expect(new Set(regionals)).toEqual(new Set(['SUDESTE']));

    await page.goto(sulFindingUrl);
    await expect(page.getByTestId('not-found')).toBeVisible();
    await ctx.close();
  });
});

test.describe('Workspace de exceção', () => {
  test('memória de cálculo e timeline aparecem ANTES de a minuta da IA terminar o streaming', async ({ page }) => {
    await login(page, 'auditor.sudeste@demo.local');
    await openFinding(page, 'LPU_PRICE_DIVERGENCE');

    await expect(page.getByTestId('calc-memo')).toBeVisible();
    await expect(page.getByTestId('finding-exposure')).toContainText('R$');
    await expect(page.getByTestId('timeline').locator('li[data-active]')).toHaveCount(1);
    await expect(page.getByTestId('draft-done')).toHaveCount(0);

    await expect(page.getByTestId('draft-text')).not.toBeEmpty({ timeout: 10_000 });
    const partial = (await page.getByTestId('draft-text').textContent()) ?? '';
    await expect(page.getByTestId('draft-done')).toBeVisible({ timeout: 20_000 });
    const full = (await page.getByTestId('draft-text').textContent()) ?? '';
    expect(full.length).toBeGreaterThan(partial.length);
  });

  test('minuta refeita após interrupção não mantém o texto parcial', async ({ page }) => {
    const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    await page.route('**/api/findings/*/draft', (route) =>
      route.fulfill({
        contentType: 'text/event-stream',
        body: sse('token', { text: 'texto parcial' }) + sse('reset', {}) + sse('token', { text: 'Minuta completa.' }) + sse('done', {}),
      }),
    );
    await login(page, 'gestor@demo.local');
    await openFinding(page, 'BALANCE_EXCEEDED');
    await expect(page.getByTestId('draft-done')).toBeVisible();
    await expect(page.getByTestId('draft-text')).toHaveText('Minuta completa.');
  });

  test('valores dos lançamentos e a fonte cabem nos painéis em 1366 px', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await login(page, 'gestor@demo.local');
    for (const rule of ['BALANCE_EXCEEDED', 'LPU_PRICE_DIVERGENCE']) {
      await openFinding(page, rule);
      const clipped = await page
        .locator('.workspace .table-wrap, .workspace .alert, .workspace .ledger-line')
        .evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent));
      expect(clipped).toEqual([]);
    }
  });

  test('rejeição exige motivo estruturado e justificativa, e fica registrada na trilha', async ({ page }) => {
    await login(page, 'auditor.sudeste@demo.local');
    await openFinding(page, 'SLA_DEFLATOR_NOT_APPLIED');

    await page.getByTestId('btn-reject').click();
    await page.getByTestId('decision-submit').click();
    await expect(page.getByText('Selecione o motivo da rejeição.')).toBeVisible();
    await expect(page.getByText('Justifique com pelo menos 10 caracteres.')).toBeVisible();

    await page.getByTestId('reject-reason').selectOption('EXCECAO_CONTRATUAL_DOCUMENTADA');
    await page.getByTestId('decision-comment').fill('Deflator dispensado pelo termo de ajuste de conduta de 2025.');
    await page.getByTestId('decision-submit').click();

    await expect(page.getByTestId('decision-final')).toContainText('Rejeitado');
    await expect(page.getByTestId('decision-final')).toContainText('Exceção contratual documentada');
    await page.reload();
    await expect(page.getByTestId('decision-final')).toContainText('Rejeitado');
    await expect(page.getByRole('cell', { name: 'Deflator dispensado pelo termo de ajuste de conduta de 2025.' })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Rejeitou' })).toBeVisible();
    await expect(page.getByTestId('btn-reject')).toHaveCount(0);
  });
});

test.describe('IA com aprovação humana', () => {
  test('auditor apenas consulta propostas; gestora aprova uma proposta com grounding', async ({ browser }) => {
    const aCtx = await browser.newContext();
    const auditor = await aCtx.newPage();
    await login(auditor, 'auditor.sul@demo.local');
    await auditor.goto('/proposals');
    await expect(auditor.getByText('a revisão é feita por gestores')).toBeVisible();
    await expect(auditor.getByRole('button', { name: 'Aprovar e aplicar' })).toHaveCount(0);
    await aCtx.close();

    const gCtx = await browser.newContext();
    const gestor = await gCtx.newPage();
    await login(gestor, 'gestor@demo.local');
    await gestor.goto('/proposals');
    const countBefore = Number((await gestor.getByTestId('pending-count').textContent())?.match(/\d+/)?.[0]);
    const pending = gestor.getByTestId('proposal').filter({ has: gestor.getByRole('button', { name: 'Aprovar e aplicar', disabled: false }) }).first();
    await expect(pending).toBeVisible();
    await pending.getByRole('button', { name: 'Aprovar e aplicar' }).click();
    await expect(gestor.getByTestId('pending-count')).toHaveText(`${countBefore - 1} aguardando revisão`);
    await gCtx.close();
  });

  test('assistente do contrato responde em streaming com dados do sistema', async ({ page }) => {
    await login(page, 'auditor.sudeste@demo.local');
    await page.goto('/contracts/CT-1004');
    await page.getByTestId('qa-input').fill('Qual é o saldo disponível?');
    await page.getByRole('button', { name: 'Perguntar' }).click();
    await expect(page.getByTestId('qa-messages').locator('.msg.ai')).toContainText('R$', { timeout: 20_000 });
  });

  test('operação é exclusiva do admin', async ({ page }) => {
    await login(page, 'auditor.sudeste@demo.local');
    await expect(page.getByRole('link', { name: 'Operação' })).toHaveCount(0);
    await page.goto('/ops');
    await expect(page.getByTestId('not-found')).toBeVisible();
  });
});

test.describe('Paginação', () => {
  test('a lista de exceções navega entre páginas mantendo os filtros', async ({ page }) => {
    await login(page, 'gestor@demo.local');
    const total = Number(await page.getByTestId('kpi-total').innerText());
    expect(total).toBeGreaterThan(10);

    await page.getByRole('navigation', { name: 'Paginação de exceções' }).getByRole('link', { name: '10', exact: true }).click();
    await expect(page.getByTestId('pager-range')).toContainText(`1 a 10 de ${total}`);
    await expect(page.getByTestId('finding-row')).toHaveCount(10);
    const ids = () => page.getByTestId('finding-row').locator('a.row-link').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
    const firstPage = await ids();

    await page.getByRole('link', { name: 'Próxima página' }).click();
    await expect(page).toHaveURL(/page=2/);
    await expect(page.getByTestId('pager-range')).toContainText(`11 a ${Math.min(20, total)} de ${total}`);
    const secondPage = await ids();
    expect(secondPage).toHaveLength(Math.min(10, total - 10));
    expect(secondPage.filter((id) => firstPage.includes(id))).toEqual([]);

    const pager = page.getByTestId('pager');
    await pager.getByRole('link', { name: 'Primeira página' }).click();
    await expect(page.getByTestId('pager-range')).toContainText(`1 a 10 de ${total}`);
    await expect(pager.getByRole('link', { name: 'Primeira página' })).toHaveCount(0);
    await pager.getByRole('link', { name: 'Última página' }).click();
    const last = Math.ceil(total / 10);
    await expect(pager).toContainText(`Página ${last} de ${last}`);
    await expect(pager.getByRole('link', { name: 'Última página' })).toHaveCount(0);
    await expect(page.getByTestId('finding-row')).toHaveCount(total - (last - 1) * 10);

    await page.locator('select[name="severity"]').selectOption('HIGH');
    await page.getByRole('button', { name: 'Aplicar filtros' }).click();
    await expect(page).toHaveURL(/severity=HIGH/);
    await expect(page).not.toHaveURL(/page=2/);
    await expect(page).toHaveURL(/pageSize=10/);
    await expect(page.getByTestId('finding-row').first()).toBeVisible();
    for (const row of await page.getByTestId('finding-row').all()) await expect(row).toContainText('Alta');

    await page.goto('/?page=99');
    await expect(page.getByText('Esta página não existe mais')).toBeVisible();
  });
});

test.describe('Tema', () => {
  test('o tema escolhido vale já na renderização do servidor e persiste; "sistema" segue o dispositivo', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await login(page, 'auditor.sul@demo.local');
    const html = page.locator('html');
    const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const lightBg = await bg();

    await page.getByRole('radio', { name: 'Tema escuro' }).click();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await expect.poll(bg).not.toBe(lightBg);
    const darkBg = await bg();

    const res = await page.request.get('/');
    expect(await res.text()).toContain('data-theme="dark"');
    await page.reload();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByRole('radio', { name: 'Tema escuro' })).toHaveAttribute('aria-checked', 'true');

    await page.getByRole('radio', { name: 'Seguir o sistema' }).click();
    await expect(html).not.toHaveAttribute('data-theme', /.+/);
    expect(await bg()).toBe(lightBg);
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(bg).toBe(darkBg);
  });
});

test.describe('Contrato numa data', () => {
  test('as páginas de contrato cabem na largura do celular', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page, 'admin@demo.local');
    for (const id of ['CT-1001', 'CT-1002', 'CT-1003', 'CT-1004', 'CT-1005']) {
      await page.goto(`/contracts/${id}`);
      await expect(page.getByRole('heading', { name: `Contrato ${id}` })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      const clipped = await page.locator('.balance > div').evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth).length);
      expect(clipped).toBe(0);
    }
  });

  test('a lista de contratos abre o contrato pelo botão de visualizar', async ({ page }) => {
    await login(page, 'auditor.sul@demo.local');
    await page.goto('/contracts');
    await page.getByRole('link', { name: 'Ver contrato CT-1002' }).click();
    await expect(page).toHaveURL(/\/contracts\/CT-1002$/);
    await expect(page.getByRole('heading', { name: 'Contrato CT-1002' })).toBeVisible();
  });

  test('a data é digitada em dd/mm/aaaa ou escolhida no calendário, e data inválida é recusada', async ({ page }) => {
    await login(page, 'auditor.sul@demo.local');
    await page.goto('/contracts/CT-1002');
    const field = page.getByTestId('date-text');

    await field.pressSequentially('15032025');
    await expect(field).toHaveValue('15/03/2025');
    await page.getByRole('button', { name: 'Mostrar' }).click();
    await expect(page.getByText('Estado em 15/03/2025')).toBeVisible();
    await expect(field).toHaveValue('15/03/2025');

    await expect(page.getByRole('button', { name: 'Abrir calendário' })).toBeVisible();
    await page.getByTestId('date-picker').fill('2025-06-10');
    await expect(field).toHaveValue('10/06/2025');

    await field.fill('');
    await field.pressSequentially('31022025');
    expect(await field.evaluate((e: HTMLInputElement) => e.validationMessage)).toBe('Data inválida. Use dd/mm/aaaa.');

    await page.goto('/contracts/CT-1002?competence=2025-03-15');
    await expect(field).toHaveValue('15/03/2025');
  });
});
