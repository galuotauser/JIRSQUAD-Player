// Optional desktop layout regression test. Run with local Playwright, not in the shipped app.
// Set MACLOURIER_BROWSER to a compatible Chromium executable when not using Playwright's default.
"use strict";
const path = require("node:path");
const fs = require("node:fs");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");
const root = path.join(__dirname, "..");
const out = path.join(root, "build", "audit-351", "after");
const href = pathToFileURL(path.join(root, "index.html")).href;
const sizes = [[640,500], [980,700], [1440,900], [1920,1080]];
if (process.argv.includes("--stress")) sizes.push([716,540], [851,620], [1101,740], [1280,720]);

async function audit() {
  const issues = [], counts = {layouts:0, placeholders:0, interactions:0};
  fs.mkdirSync(out, {recursive:true});
  const browser = await chromium.launch({executablePath:process.env.MACLOURIER_BROWSER || undefined, args:["--mute-audio"]});
  try {
    for (const [width,height] of sizes) {
      const theme = [640,1440].includes(width) ? "dynamic" : "pearl";
      const p = await browser.newPage({viewport:{width,height}, reducedMotion:"reduce"});
      p.setDefaultTimeout(5000);
      p.on("pageerror", e => issues.push({width, error:e.message}));
      // Use only local files and a disposable profile. No media or account requests.
      await p.route(/^https?:\/\//, r => r.abort());
      await p.route("**/hls.min.js", r => r.fulfill({path:path.join(root, "build", "webview2-1.0.3856.49", "hls.min.js")}));
      await p.addInitScript(theme => {
        localStorage.setItem("nw_ui", JSON.stringify({theme,motion:"off"}));
      }, theme);
      await p.goto(href);
      await p.waitForSelector("#waveGrid .track-card");
      // Do not wait for unrelated temporary offline notices; dismiss fixtures only.
      await p.locator("#toasts").evaluate(t=>t.replaceChildren());
      await p.evaluate(() => { state.liked=DEMO.slice(); renderUserLists(); switchView("library"); });
      const snap = label => p.screenshot({path:path.join(out,label+width+".png"), animations:"disabled"});
      const fonts = await p.locator('#fontChoices [data-choice=font]').evaluateAll(items => items.map(el => el.dataset.value));
      if (fonts.length<12) throw new Error("Missing font choices");
      for (const navigation of ["top","left"]) {
        for (const font of fonts) {
          const result = await p.evaluate(async ({font,navigation,theme}) => {
            document.body.dataset.navigation=navigation;
            Studio.appearance(theme,font);
            document.body.getBoundingClientRect();
            await document.fonts.ready;
            const failures=[], ctx=document.createElement("canvas").getContext("2d");
            for (const id of ["librarySearch","searchInput"]) {
              const input=document.getElementById(id);
              const s=getComputedStyle(input,"::placeholder"), box=getComputedStyle(input);
              ctx.font=[s.fontStyle,s.fontWeight,s.fontSize,s.fontFamily].join(" ");
              ctx.letterSpacing=s.letterSpacing==="normal" ? "0px" : s.letterSpacing;
              const need=Math.ceil(ctx.measureText(input.placeholder).width);
              const room=input.clientWidth-parseFloat(box.paddingLeft)-parseFloat(box.paddingRight);
              if (!input.placeholder || need>room) failures.push({id,need,room});
            }
            for (const el of document.querySelectorAll(".library-filter, #main, #windowBar, #playerBar, #view-library .hub-heading")) {
              if (el.scrollWidth>el.clientWidth+2) failures.push({id:el.id||el.className,overflow:el.scrollWidth-el.clientWidth});
            }
            const source=document.getElementById("librarySource"), sort=document.getElementById("libraryOrder");
            if (sort.getBoundingClientRect().top > source.getBoundingClientRect().top+2)
              failures.push({id:"libraryOrder",orphan:true});
            const row=source.closest(".library-filter").getBoundingClientRect();
            if (Math.abs(sort.getBoundingClientRect().right-row.right)>2)
              failures.push({id:"libraryOrder",misaligned:true});
            const labels=document.querySelectorAll("#view-artist .hero-kicker, #view-spotify .hub-tag, #view-find .hub-tag");
            for (const label of labels) if (parseFloat(getComputedStyle(label).fontSize)<11)
              failures.push({id:label.closest(".view").id,smallLabel:true});
            return failures;
          }, {font,navigation,theme});
          counts.layouts++; counts.placeholders+=2;
          if (result.length) issues.push({width,navigation,font,failures:result});
          if (navigation==="top" && ["manrope","press","unbounded"].includes(font)) await snap("library-"+font+"-");
        }
      }
      await p.evaluate(theme => {document.body.dataset.navigation="top"; Studio.appearance(theme,"manrope")},theme);
      const check=(ok,message)=>{ counts.interactions++; if(!ok) issues.push({width, interaction:message}); };
      await p.selectOption("#libraryOrder","artist");
      await p.fill("#librarySearch","no-matches-test-351");
      await snap("library-empty-");
      check(await p.isDisabled("#libraryPlay") && await p.isVisible("#libraryTracks .empty"), "No results state");
      const reset = p.locator("#libraryTracks [data-action=reset-library]");
      if (await reset.count()) await reset.click();
      check(await p.evaluate(()=>document.activeElement.id==="librarySearch" &&
        document.querySelector("#librarySearch").value==="" && document.querySelector("#librarySource").value==="all" &&
        document.querySelector("#libraryOrder").value==="artist"),
        "Reset filters should restore the list and focus");
      await p.fill("#librarySearch","SoundHelix");
      check(await p.locator("#libraryTracks .track-row").count()===10,"Restore filtered library");
      await p.keyboard.press("Control+k");
      check(await p.evaluate(()=>document.activeElement.id==="searchInput"),"Ctrl+K from library filter should focus global search");
      await p.evaluate(()=>switchView("search"));
      check(!await p.locator("#sourceChips,#searchFind").count(),"Search should have a single combined mode");
      await p.fill("#searchInput","local-no-match");
      await p.press("#searchInput","Enter");
      await p.locator("#searchResults .loading").waitFor({state:"hidden"});
      await snap("search-empty-");
      const changeQuery = p.locator("#searchResults [data-action=revise-search]");
      if (await changeQuery.count()) await changeQuery.click();
      check(await p.evaluate(()=>document.activeElement.id==="searchInput" &&
        document.activeElement.selectionStart===0 && document.activeElement.selectionEnd==="local-no-match".length),
        "No matches should offer to revise the current query");
      await p.click("#clearSearch");
      check(await p.isVisible("#searchResults .collection-empty") && !(await changeQuery.count()),"Restore search help");
      await p.click("#queueBtn");
      await p.click("#lookShortcut");
      await snap("appearance-");
      check(!(await p.isVisible("#queueDrawer")),"Opening Appearance should replace the queue, not cover it");
      await p.keyboard.press("Escape");
      check(!(await p.isVisible("#lookDock")),"Escape closes Appearance");
      await p.click("#eqBtn");
      await snap("equalizer-");
      await p.click("#lookShortcut");
      check(!(await p.isVisible("#eqPanel")),"Opening Appearance should replace EQ, not cover it");
      await p.keyboard.press("Escape");
      await p.click("#queueBtn");
      await snap("queue-");
      const shelfReachable=await p.locator("#shelfButton").evaluate(button=>{
        const box=button.getBoundingClientRect();return button.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
      });
      check(shelfReachable,"Playlist button reachable while queue is open");
      if(shelfReachable) await p.click("#shelfButton"); else await p.locator("#shelfButton").press("Enter");
      check(!(await p.isVisible("#queueDrawer")),"Opening playlists should replace the queue");
      await p.keyboard.press("Escape");
      if (await p.isVisible("#queueDrawer")) await p.click("#queueClose");
      await p.click('[data-view="library"]');
      await p.focus("#librarySearch");
      await p.evaluate(()=>document.activeElement.dispatchEvent(new KeyboardEvent("keydown",
        {key:"л",code:"KeyK",ctrlKey:true,bubbles:true,cancelable:true})));
      check(await p.evaluate(()=>document.activeElement.id==="searchInput"),"Ctrl+K with Russian keyboard");
      // Measure actual surfaces, including the floating player and floating menu.
      const panelChecks=await p.evaluate(() => {
        const results=[];
        for (const navigation of ["top","bottom","left","right","floating"]) {
          for (const playerStyle of ["classic","strip","island"]) {
            Object.assign(document.body.dataset,{navigation,playerStyle});
            for(const [button,panel] of [["queueBtn","queueDrawer"],["eqBtn","eqPanel"],["lookShortcut","lookDock"]]){
              document.getElementById(button).click();
              const r=document.getElementById(panel).getBoundingClientRect();
              const main=document.getElementById("main").getBoundingClientRect();
              results.push({navigation,playerStyle,panel,ok:r.width>0 && r.height>0 &&
                r.left>=main.left && r.right<=main.right && r.top>=main.top && r.bottom<=main.bottom});
              document.getElementById(button).click();
            }
          }
        }
        return results;
      });
      counts.panels=(counts.panels||0)+panelChecks.length;
      for(const row of panelChecks) if(!row.ok) issues.push({width,...row});
      await p.close();
    }
  } finally {await browser.close();}
  const report={counts,issues};
  fs.writeFileSync(path.join(out,"report.json"),JSON.stringify(report,null,2));
  console.log(JSON.stringify({counts,issues:issues.length,examples:issues.slice(0,8)}));
  if (issues.length) process.exitCode=1;
}
audit().catch(error=>{console.error(error);process.exitCode=1;});
