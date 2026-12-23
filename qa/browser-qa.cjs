const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
fs.mkdirSync('artifacts', {recursive:true});

(async () => {
  const browser = await chromium.launch({headless:true});
  const results = [];
  const page = await browser.newPage({viewport:{width:1440,height:1000}});
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', msg => { if(msg.type()==='error') errors.push(msg.text()); });
  page.on('dialog', dialog => dialog.accept());

  async function check(name, fn) {
    try { await fn(); results.push({name,status:'PASS'}); }
    catch(e) { results.push({name,status:'FAIL',error:e.message}); }
  }
  async function nav(pageName) {
    await page.locator('.nav-btn[data-page="'+pageName+'"]').click();
    await page.locator('#'+pageName+'.page.active').waitFor();
  }

  await page.goto('http://127.0.0.1:8080/',{waitUntil:'domcontentloaded'});
  await page.evaluate(()=>localStorage.clear());
  await page.reload({waitUntil:'domcontentloaded'});
  await page.screenshot({path:'artifacts/dashboard.png',fullPage:true});

  await check('All five navigation destinations', async()=>{
    for(const id of ['dashboard','calculator','advisor','outages','about']) await nav(id);
    assert.equal(await page.locator('.nav-btn.active').getAttribute('data-page'),'about');
  });

  await check('Bill calculator: 350 × 50 = PKR 17,500', async()=>{
    await nav('calculator');
    await page.locator('#units').fill('350');
    await page.locator('#rate').fill('50');
    await page.locator('#billForm button[type=submit]').click();
    await page.locator('#billResult.show').waitFor();
    assert.match(await page.locator('#billAmount').innerText(),/17,?500/);
    await page.screenshot({path:'artifacts/bill-calculator-result.png',fullPage:true});
  });

  await check('Bill calculator: decimal inputs and zero value', async()=>{
    await page.locator('#units').fill('12.5');
    await page.locator('#rate').fill('0');
    await page.locator('#billForm button[type=submit]').click();
    await page.waitForFunction(()=>document.querySelector('#billResult').classList.contains('show') && document.querySelector('#billAmount').textContent.trim()==='PKR 0');
    assert.match(await page.locator('#billAmount').innerText(),/PKR\s*0/);
    await page.locator('#units').fill('1.2');
    await page.locator('#rate').fill('10.5');
    await page.locator('#billForm button[type=submit]').click();
    await page.waitForTimeout(250);
    assert.match(await page.locator('#billAmount').innerText(),/12\.6/);
  });

  await check('Bill calculator rejects blank and out-of-range values', async()=>{
    await page.locator('#units').fill('');
    await page.locator('#rate').fill('50');
    await page.locator('#billForm button[type=submit]').click();
    assert.equal(await page.locator('#units').evaluate(el=>el.checkValidity()),false);
    await page.locator('#units').fill('1000001');
    assert.equal(await page.locator('#units').evaluate(el=>el.checkValidity()),false);
  });

  await check('Appliance wattage and hours controls render and edit', async()=>{
    await nav('advisor');
    const ac=page.locator('.appliance').filter({hasText:'Air Conditioner'}).first();
    assert.equal(await ac.locator('input[aria-label="Air Conditioner power in watts"]').count(),1);
    assert.equal(await ac.locator('input[aria-label="Air Conditioner daily operating hours"]').count(),1);
    await ac.locator('input[aria-label="Air Conditioner power in watts"]').fill('2000');
    await ac.locator('input[aria-label="Air Conditioner power in watts"]').press('Tab');
    await page.waitForTimeout(100);
    const ac2=page.locator('.appliance').filter({hasText:'Air Conditioner'}).first();
    assert.equal(await ac2.locator('input[aria-label="Air Conditioner power in watts"]').inputValue(),'2000');
  });

  await check('Create custom appliance and persist it', async()=>{
    await page.locator('#addApplianceBtn').click();
    await page.locator('#applianceDialog[open]').waitFor();
    await page.locator('#newApplianceName').fill('QA Water Pump');
    await page.locator('#newApplianceWatts').fill('500');
    await page.locator('#newApplianceHours').fill('2');
    await page.locator('#newApplianceForm button[type=submit]').click();
    await page.locator('.appliance').filter({hasText:'QA Water Pump'}).waitFor();
    assert.equal(await page.locator('#applianceDialog').evaluate(el=>el.open),false);
    await page.reload();
    await nav('advisor');
    await page.locator('.appliance').filter({hasText:'QA Water Pump'}).waitFor();
  });

  await check('Appliance removal works', async()=>{
    const pump=page.locator('.appliance').filter({hasText:'QA Water Pump'}).first();
    await pump.getByRole('button',{name:'Remove'}).click();
    await page.locator('.appliance').filter({hasText:'QA Water Pump'}).waitFor({state:'detached'});
    assert.equal(await page.locator('.appliance').filter({hasText:'QA Water Pump'}).count(),0);
  });

  await check('Energy analysis and recommendations render', async()=>{
    await page.locator('#analyzeBtn').click();
    await page.locator('#advisorResult.show').waitFor();
    assert.notEqual(await page.locator('#dailyEnergy').innerText(),'—');
    assert.notEqual(await page.locator('#monthlyEnergy').innerText(),'—');
    await page.locator('#recommendations .recommendation').first().waitFor({timeout:3000});
    const recommendationText=await page.locator('#recommendations').evaluate(el=>el.textContent.trim());
    assert.ok(recommendationText.length>0,'at least one recommendation should contain text');
    await page.screenshot({path:'artifacts/energy-advisor-recommendations.png',fullPage:true});
  });

  await check('Outage record create, edit, update and delete', async()=>{
    await nav('outages');
    await page.locator('#outageDate').fill('2026-12-24');
    await page.locator('#outageArea').fill('QA Gulshan');
    await page.locator('#outageStart').fill('14:00');
    await page.locator('#outageEnd').fill('15:00');
    await page.locator('#outageNotes').fill('QA persistence record');
    await page.locator('#outageForm button[type=submit]').click();
    const row=page.locator('#outageList tbody tr').filter({hasText:'QA Gulshan'}).first();
    await row.waitFor();
    await row.getByRole('button',{name:'Edit'}).click();
    assert.equal(await page.locator('#outageArea').inputValue(),'QA Gulshan');
    await page.locator('#outageArea').fill('QA Updated Area');
    await page.locator('#outageForm button[type=submit]').click();
    const updated=page.locator('#outageList tbody tr').filter({hasText:'QA Updated Area'}).first();
    await updated.waitFor();
    await updated.getByRole('button',{name:'Delete'}).click();
    await page.locator('#outageList tbody tr').filter({hasText:'QA Updated Area'}).waitFor({state:'detached'});
    await page.screenshot({path:'artifacts/outage-records.png',fullPage:true});
  });

  await check('Outage validation rejects identical start/end time', async()=>{
    await page.locator('#outageDate').fill('2026-12-24');
    await page.locator('#outageArea').fill('QA Invalid');
    await page.locator('#outageStart').fill('10:00');
    await page.locator('#outageEnd').fill('10:00');
    await page.locator('#outageForm button[type=submit]').click();
    const toastText=await page.locator('#toast').innerText();
    assert.match(toastText,/identical/i);
    const listText=await page.locator('#outageList').innerText();
    assert.equal(listText.includes('QA Invalid'),false);
  });

  await check('Outage record persists after page refresh', async()=>{
    await page.locator('#outageEnd').fill('11:00');
    await page.locator('#outageForm button[type=submit]').click();
    await page.reload();
    await nav('outages');
    await page.locator('#outageList').getByText('QA Invalid',{exact:false}).waitFor();
  });

  await check('Dashboard chart and historical record update', async()=>{
    await nav('dashboard');
    assert.ok(await page.locator('#energyChart rect').count()>0);
    const before=await page.locator('#energyChart').innerHTML();
    await page.locator('#historyMonth').fill('2026-10');
    await page.locator('#historyUnits').fill('444');
    await page.locator('#historyForm button[type=submit]').click();
    await page.waitForTimeout(100);
    const labels=await page.locator('#energyChart rect[data-index]').evaluateAll(bars=>bars.map(bar=>bar.getAttribute('aria-label')));
    assert.ok(labels.some(label=>label && label.includes('444')),'updated 444 kWh record should appear in chart data');
    assert.equal(await page.locator('#energyChart rect[data-index]').count(),6);
  });

  await check('Responsive layout at tablet, mobile and narrow widths', async()=>{
    for(const width of [1024,768,390,320]) {
      await page.setViewportSize({width,height:850});
      const metrics=await page.evaluate(()=>({
        viewport:document.documentElement.clientWidth,
        scroll:document.documentElement.scrollWidth,
        body:document.body.scrollWidth
      }));
      assert.ok(metrics.scroll<=width+2,'horizontal overflow at '+width+'px: '+JSON.stringify(metrics));
      await nav('dashboard');
    }
    await page.setViewportSize({width:1440,height:1000});
  });

  await check('Browser runtime has no uncaught JavaScript errors', async()=>{
    assert.deepEqual(errors,[]);
  });

  console.log(JSON.stringify({results,passed:results.filter(x=>x.status==='PASS').length,failed:results.filter(x=>x.status==='FAIL').length,errors},null,2));
  await browser.close();
  if(results.some(x=>x.status==='FAIL')) process.exit(1);
})().catch(e=>{console.error(e);process.exit(1);});