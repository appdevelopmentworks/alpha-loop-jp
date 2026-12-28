/* Buildless, same-origin dashboard. All imported strings are rendered as text. */
(() => {
  "use strict";
  const gradeLabel = {synthetic:"合成データ", reconstructed:"再構成・参考集計", observed:"観測データ", vendor_pit:"時点保証データ"};
  const stageLabel = {EARLY:"初動", PREMOVE:"未上昇", WATCH:"材料監視"};
  const marketLabel = {Prime:"プライム", Standard:"スタンダード", Growth:"グロース"};
  const outcomeLabel = {pending:"評価待ち", horizon_incomplete:"翌営業日待ち", price_unknown:"株価不明", adjustment_unknown:"調整不明"};
  const executionLabel = {unknown:"不明", unfilled:"未約定", limit_up:"ストップ高", halted:"売買停止", proxy_only:"価格proxyのみ", cost_unset:"費用未設定"};
  const cohortKey = day => JSON.stringify([day.data_grade, day.strategy_id, day.strategy_version, day.threshold,
    ["observed","vendor_pit"].includes(day.data_grade) ? day.prediction_eligible : false]);
  const negativeMiss = row => row.hit === false && Number.isFinite(row.close_return) && row.close_return < 0;
  const signedPercent = n => !Number.isFinite(n) ? "—" : (n>0?"+":"")+(n*100).toFixed(2)+"%";
  const stats = days => {
    const rows = days.flatMap(d => d.candidates), known = rows.filter(r => typeof r.hit === "boolean");
    const hits = known.filter(r => r.hit).length;
    const declines = known.filter(negativeMiss).map(r=>r.close_return);
    return {candidates:rows.length, evaluated:known.length, hits, misses:known.length-hits,
      unknown:rows.length-known.length, hit_rate:known.length ? hits/known.length : null,
      negative_misses:declines.length, misses_close_unknown:known.filter(r=>!r.hit&&!Number.isFinite(r.close_return)).length,
      worst_miss_close_return:declines.length?Math.min(...declines):null};
  };
  const priceBandLabels = {below_1000:"1,000円未満", "1000_to_1200":"1,000〜1,200円", above_1200:"1,200円超（旧条件）", unknown:"価格不明"};
  const priceBandStats = days => Object.fromEntries(Object.keys(priceBandLabels).map(key =>
    [key, stats(days.map(day => ({...day, candidates:day.candidates.filter(row => (row.price_band || "unknown") === key)})))]));
  const patternLabels = {A:"A　底値圏・出来高蓄積", B:"B　急増後の沈静化", C:"C　底値圏・出来高枯渇",
    D:"D　B・C複合条件", E:"E　底値横ばい・出来高減少", B2:"B2　急増日の上昇・直近の出来高優先",
    F:"F　底値圏・出来高急増"};
  const scopes = {ABC:["A","B","C"], ABCDE:["A","B","C","D","E"],
    ALL:["A","B","B2","C","D","E"], B_B2:["B","B2"],
    WITH_F:["A","B","B2","C","D","E","F"], BASE_F:["F"]};
  const patternDays = (days, scope) => days.filter(day => scopes[scope].every(key => day.pattern_watch?.[key]));
  const defaultScope = days => ["WITH_F","ALL","ABCDE","ABC"].find(k=>patternDays(days,k).length) || "ABC";
  function compareB(days) {
    const result={shared:0,bOnlyHits:0,b2OnlyHits:0};
    for (const day of patternDays(days,"B_B2")) {
      const b=day.pattern_watch.B.rows, b2=day.pattern_watch.B2.rows;
      const original=new Set(b.map(r=>r.symbol)), revised=new Set(b2.map(r=>r.symbol));
      result.shared+=b.filter(r=>revised.has(r.symbol)).length;
      result.bOnlyHits+=b.filter(r=>r.hit===true && !revised.has(r.symbol)).length;
      result.b2OnlyHits+=b2.filter(r=>r.hit===true && !original.has(r.symbol)).length;
    }
    return result;
  }
  function patternStats(days, scope = defaultScope(days)) {
    const recorded = patternDays(days,scope);
    const comparison = scope==="B_B2" ? {} : {baseline:stats(recorded)};
    for (const key of scopes[scope]) {
      const groups = recorded.map(day => day.pattern_watch[key]);
      const top = stats(groups.map(group => ({candidates:group.rows})));
      const sum = (section, field) => groups.reduce((n, group) => n + group[section][field], 0);
      const valid = sum("all","evaluated"), hits = sum("all","hits");
      comparison[key] = {...top, overlap:sum("top","overlap"), extraHits:sum("top","extra_hits"),
        allCount:sum("all","candidates"), allHits:hits, allValid:valid, allRate:valid ? hits/valid : null};
    }
    return comparison;
  }
  const filterDays = (days, cohort, start, end) => days.filter(d => cohortKey(d) === cohort && d.session >= start && d.session <= end);
  const shiftDate = (value, delta) => { const date = new Date(value + "T00:00:00Z"); date.setUTCDate(date.getUTCDate()+delta); return date.toISOString().slice(0,10); };
  const csvCell = value => {
    let text = value == null ? "" : String(value);
    if (typeof value === "string" && /^[=+\-@\t\r\n]/.test(text)) text = "'"+text;
    return '"'+text.replaceAll('"','""')+'"';
  };
  const horizons = [1,2,3,5];
  const horizonLabels = {hit:"的中", miss:"未達", pending:"判定待ち", unknown:"不明"};
  function horizonState(day, row, h) {
    if(h===1) {
      if(typeof row.hit==="boolean") return row.hit ? "hit" : "miss";
      return ["pending","horizon_incomplete"].includes(row.outcome_status) ? "pending" : "unknown";
    }
    if(!day.horizons || day.horizons.elapsed<h) return "pending";
    const flags=[row.hit, ...day.horizons.paths[row.symbol].slice(0,h-1)];
    if(flags.length!==h || flags.some(v=>typeof v!=="boolean")) return "unknown";
    return flags.some(Boolean) ? "hit" : "miss";
  }
  function arrivalStats(rows) {
    const hits=rows.map(r=>r.arrival).filter(Boolean);
    const days=hits.map(r=>r.day).sort((a,b)=>a-b);
    const n=days.length;
    const measured=hits.filter(r=>Number.isFinite(r.min_drop) && Number.isFinite(r.max_drop));
    const mean=values=>values.length ? values.reduce((a,b)=>a+b,0)/values.length : null;
    const stats={reached:n, mean_days:mean(days), drop_count:measured.length,
      median_days:n ? (days[Math.floor((n-1)/2)]+days[Math.floor(n/2)])/2 : null};
    for(let i=1;i<=5;i++) stats["day_"+i]=days.filter(d=>i===d).length;
    for(const field of ["min_drop","max_drop"]) {
      const values=measured.map(r=>r[field]);
      stats["mean_"+field]=mean(values);
      stats["worst_"+field]=values.length ? Math.max(...values) : null;
    }
    return stats;
  }
  function horizonStats(days, scope="each", fixed=false) {
    const all=scope==="each", common=all ? days : patternDays(days,scope);
    const keys=all ? scopes.WITH_F.filter(k=>days.some(d=>d.pattern_watch?.[k])) : scopes[scope];
    const comparison={};
    for(const key of (scope==="B_B2" ? keys : ["baseline",...keys])) {
      const recorded=common.filter(d=>key==="baseline" || d.pattern_watch?.[key]);
      const rows=[];
      for(const day of recorded) {
        const picks=key==="baseline" ? day.candidates : day.pattern_watch[key].rows;
        for(const row of picks) {
          const states=horizons.map(h=>horizonState(day,row,h));
          const arrival=day.horizons?.arrivals?.[row.symbol];
          if(!fixed || ["hit","miss"].includes(states[3])) rows.push({day,row,states,arrival});
        }
      }
      const totals=horizons.map((h,i)=>{
        const counts={hit:0,miss:0,unknown:0,pending:0};
        for(const entry of rows) counts[entry.states[i]]++;
        const valid=counts.hit+counts.miss;
        return {...counts,valid,rate:valid ? counts.hit/valid : null};
      });
      comparison[key]={rows,totals,recorded,arrival:arrivalStats(rows)};
    }
    return comparison;
  }
  if (typeof module !== "undefined") module.exports = {stats, priceBandStats, patternStats, horizonStats, compareB, cohortKey, filterDays, shiftDate, csvCell, negativeMiss, signedPercent};
  if (typeof document === "undefined") return;
  const $ = id => document.getElementById(id);
  const number = n => n.toLocaleString("ja-JP");
  const percent = n => n == null ? "—" : (n*100).toFixed(1)+"%";
  const text = (id, value) => { $(id).textContent = value; };
  const node = (tag, value, cls) => { const element = document.createElement(tag); if (value != null) element.textContent=value; if(cls) element.className=cls; return element; };
  const timestamp = value => value ? new Date(value).toLocaleString("ja-JP", {timeZone:"Asia/Tokyo",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"})+" JST" : "保存データなし";
  let data, cohort, period=30, selected;

  function download(day, results) {
    const columns = ["候補日","翌営業日","データ区分","条件版","コード","銘柄名","市場","候補区分","候補日の終値_円","候補日の価格帯"];
    if (results) columns.push("判定状態","的中","翌日高値上昇率","翌日終値騰落率_前日終値比","不的中かつ終値下落","約定情報");
    const lines = [columns.map(csvCell).join(",")];
    for (const r of day.candidates) {
      const values = [day.session,day.next_session,day.data_grade,day.strategy_version,r.symbol,r.name,r.market,r.stage,r.forecast_close_jpy,priceBandLabels[r.price_band]||"価格不明"];
      if (results) values.push(r.outcome_status,r.hit,r.high_return,r.close_return,typeof r.hit === "boolean" && Number.isFinite(r.close_return)?negativeMiss(r):null,r.execution_status);
      lines.push(values.map(csvCell).join(","));
    }
    saveCsv(lines, `${day.session}_${results ? "翌日結果" : "候補一覧"}.csv`);
  }

  function saveCsv(lines, filename) {
    const url = URL.createObjectURL(new Blob(["\uFEFF"+lines.join("\r\n")+"\r\n"],{type:"text/csv;charset=utf-8"}));
    const a=node("a"); a.href=url; a.download=filename; a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }

  const dropPercent=value=>value==null?null:+(value*100).toFixed(5);
  function dropRange(min,max) {
    if(!Number.isFinite(min) || !Number.isFinite(max)) return "—";
    const a=(100*min).toFixed(2), b=(100*max).toFixed(2);
    return (a===b ? a : a+"〜"+b)+"%";
  }
  function renderArrivals(result, threshold, fixed) {
    const body=$("arrival-totals"), dist=$("arrival-days"), save=$("arrival-csv");
    body.replaceChildren(); dist.replaceChildren();
    const lines=[["データ区分","条件版","対象営業日数","記録開始","記録終了","比較対象","集計方法","候補枠","対象件数","初到達件数",
      "1日目","2日目","3日目","4日目","5日目","平均営業日数","中央値_営業日","下落率集計件数",
      "最大下落率の平均_下限_%","最大下落率の平均_上限_%","最も大きい下落率_下限_%","最も大きい下落率_上限_%"]];
    for(const [key,{recorded,rows,arrival:s}] of Object.entries(result)) {
      if(!recorded.length) continue;
      const name=key==="baseline"?"現行候補":"仮説"+key;
      const tr=node("tr"), frequency=node("tr"), first=recorded[0];
      const counts=[1,2,3,4,5].map(n=>s["day_"+n]);
      const fields=[s.reached+"件",s.mean_days==null?"—":s.mean_days.toFixed(2)+"日",
        s.median_days==null?"—":s.median_days+"日",dropRange(s.mean_min_drop,s.mean_max_drop),
        dropRange(s.worst_min_drop,s.worst_max_drop),s.drop_count+"件"];
      tr.append(node("td",name));
      fields.forEach((value,i)=>{
        const cell=node("td",value);
        cell.dataset.label=body.closest("table").tHead.rows[0].cells[i+1].textContent;
        tr.append(cell);
      });
      body.append(tr);
      frequency.append(node("td",name),...counts.map(n=>node("td",n+"件")));
      dist.append(frequency);
      lines.push([first.data_grade,first.strategy_version,recorded.length,first.session,recorded.at(-1).session,
        $("horizon-scope").selectedOptions[0].text,$("horizon-mode").selectedOptions[0].text,name,rows.length,s.reached,
        ...counts,s.mean_days,s.median_days,s.drop_count,
        ...[s.mean_min_drop,s.mean_max_drop,s.worst_min_drop,s.worst_max_drop].map(dropPercent)]);
    }
    text("arrival-heading","＋"+(threshold*100).toFixed(0)+"%初到達までの日数と最大下落率");
    text("arrival-note",!body.children.length ? "選択した条件の記録がありません。" :
      "平均・中央値は5営業日以内に初到達した候補のみで集計します。"+
      (fixed?"5営業日分を判定できた候補に限定しています。":
      "追跡中でも到達済みなら含みます。早い到達に偏るため、公平に比べるには上の集計方法で「5営業日分がそろった同じ候補」を選んでください。"));
    save.disabled=lines.length===1;
    save.onclick=()=>saveCsv(lines.map(r=>r.map(csvCell).join(",")),"初到達と最大下落率.csv");
  }

  function renderHorizons(days, threshold) {
    const scope=$("horizon-scope"), mode=$("horizon-mode"), arm=$("horizon-arm"), query=$("horizon-query");
    scope.onchange=mode.onchange=()=>renderHorizons(days,threshold);
    const fixed=mode.value==="fixed", result=horizonStats(days,scope.value,fixed);
    renderArrivals(result,threshold,fixed);
    const summary=[["データ区分","条件版","比較対象","集計方法","候補枠","記録開始","記録終了","記録日数","営業日以内","的中","評価済み","的中率_%","判定待ち","不明"]];
    const body=$("horizon-totals"), old=arm.value;
    body.replaceChildren(); arm.replaceChildren();
    let total=0;
    for(const [key,{totals,recorded,rows}] of Object.entries(result)) {
      if(!recorded.length) continue;
      total+=rows.length;
      const label=patternLabels[key] || "現行候補", first=recorded[0], last=recorded.at(-1);
      const option=node("option",label);option.value=key;arm.append(option);
      const tr=node("tr"), name=node("td",key==="baseline"?label:"仮説"+key);
      const range=first.session.slice(5).replace("-","/")+"〜"+last.session.slice(5).replace("-","/")+" · ";
      const dateNote=node("small");
      dateNote.append(node("span",range),recorded.length+"日");
      name.append(dateNote);
      tr.append(name);
      totals.forEach((s,i)=>{
        const cell=node("td");
        cell.append(node("strong",percent(s.rate)),node("small",s.hit+" / "+s.valid));
        if(s.pending || s.unknown) {
          const wait=node("small",null,"horizon-wait");
          if(s.pending) wait.append(node("span","待ち "+s.pending));
          if(s.unknown) wait.append(node("span","不明 "+s.unknown));
          cell.append(wait);
        }
        tr.append(cell);
        summary.push([first.data_grade,first.strategy_version,scope.selectedOptions[0].text,mode.selectedOptions[0].text,
          label,first.session,last.session,recorded.length,horizons[i],s.hit,s.valid,s.rate==null?null:+(s.rate*100).toFixed(5),s.pending,s.unknown]);
      });
      body.append(tr);
    }
    const explanation="候補日終値から期限内の高値が一度でも＋"+(threshold*100).toFixed(0)+"%以上なら的中。";
    text("horizon-note",!body.children.length ? (scopes[scope.value]?.includes("F") ?
      "この期間には仮説Fの記録がありません。導入前の候補日は集計に含めません。" :
      "選択した期間・条件に共通する候補日の記録はありません。") :
      explanation+(fixed ? (total ? "各行で同じ候補を追跡します。5営業日分に欠損があるものや判定待ちは全列から除外しています。" : "まだ5営業日分の判定がそろった候補がありません。") :
      "期限が過ぎて全日分がそろった候補を集計するため、列ごとに分母が変わります。"));
    const save=$("horizon-csv");
    save.disabled=summary.length===1;
    save.onclick=()=>saveCsv(summary.map(r=>r.map(csvCell).join(",")),"期間別的中率.csv");
    if(result[old]?.recorded.length) arm.value=old;
    function detail() {
      const body=$("horizon-rows"), needle=query.value.trim().toLowerCase(), key=arm.value;
      const lines=[["候補日","条件版","データ区分","候補枠","コード","銘柄名",...horizons.map(h=>h+"営業日以内"),
        "初到達日","所要営業日数","最大下落率_下限_%","最大下落率_上限_%"]];
      body.replaceChildren();
      for(const {day,row,states,arrival} of result[key]?.rows || []) {
        if(!(row.symbol+" "+row.name).toLowerCase().includes(needle)) continue;
        const tr=node("tr");
        tr.append(node("td",day.session),node("td",row.symbol+"　"+row.name));
        const date=arrival ? day.horizons.sessions[arrival.day-1] : null;
        const reached=node("td",arrival ? arrival.day+"日目" : "—");
        if(date) reached.append(node("small",date));
        tr.append(reached,node("td",arrival && arrival.min_drop==null ? "不明" :
          dropRange(arrival?.min_drop,arrival?.max_drop)));
        for(const s of states) {
          const cell=node("td");
          cell.append(node("span",horizonLabels[s],"badge "+s));
          tr.append(cell);
        }
        body.prepend(tr);
        lines.push([day.session,day.strategy_version,day.data_grade,patternLabels[key] || "現行候補",row.symbol,row.name,
          ...states.map(s=>horizonLabels[s]),date,arrival?.day,dropPercent(arrival?.min_drop),dropPercent(arrival?.max_drop)]);
      }
      if(!body.children.length) {
        const tr=node("tr"), td=node("td","該当する候補はありません。","empty");
        td.colSpan=8;tr.append(td);body.append(tr);
      }
      $("horizon-detail-csv").disabled=lines.length===1;
      $("horizon-detail-csv").onclick=()=>saveCsv(lines.map(r=>r.map(csvCell).join(",")),"期間別判定明細.csv");
    }
    arm.onchange=query.oninput=detail;
    detail();
  }

  let chosenScope;
  function renderPatterns(days, scope = chosenScope || defaultScope(days)) {
    const picker=$("pattern-scope"), summary=$("pattern-summary-csv");
    picker.value=scope;
    picker.onchange=()=>{chosenScope=picker.value;renderPatterns(days);};
    const keys=scopes[scope];
    const recorded = patternDays(days,scope);
    $("pattern-content").hidden = !recorded.length;
    summary.disabled=!recorded.length;
    text("pattern-period", recorded.length
      ? recorded[0].session+" 〜 "+recorded.at(-1).session+" ｜ "+recorded.length+"営業日分・各枠の延べ件数"
      : keys.includes("F") ? "この期間にはFの記録がありません。導入前の比較には現行＋A〜E・B2などを選択してください。"
      : keys.includes("B2") ? "この期間にはB2の記録がありません。以前の成績は現行＋A〜Eまたは現行＋A〜Cで確認できます。"
      : scope==="ABCDE" ? "この期間にはD・Eの記録がありません。現行＋A〜Cを選ぶと以前の成績を確認できます。"
        : "この期間には仮説の記録がありません。");
    if (!recorded.length) return;
    const prefix=recorded[0].session+"_"+recorded.at(-1).session+"_"+scope;
    const totals=patternStats(recorded,scope);
    $("pattern-b-pair").hidden=!totals.B2;
    if (totals.B2) {
      const pair=compareB(recorded), b=totals.B.hit_rate, b2=totals.B2.hit_rate;
      const delta=b2==null || b==null ? "評価待ち" : ((b2>b?"+":"")+((b2-b)*100).toFixed(1)+"ポイント");
      text("pattern-b-delta","上位の的中率　B "+percent(b)+" ／ B2 "+percent(b2)+"　｜　差（B2 − B） "+delta);
      text("pattern-b-overlap","両方の上位に入った銘柄は延べ"+pair.shared+"件。評価済みのうち、Bだけの的中は"+
        pair.bOnlyHits+"件、B2だけの的中は"+pair.b2OnlyHits+"件です。");
    }
    $("pattern-totals").replaceChildren();
    for (const [key,s] of Object.entries(totals)) {
      const tr=node("tr");
      const all = key==="baseline" ? "—" : percent(s.allRate)+"（"+s.allHits+" / "+s.allValid+"）";
      tr.append(node("td",patternLabels[key] || "現行候補"), node("td",number(s.candidates)),
        node("td",s.hits+" / "+s.evaluated), node("td",percent(s.hit_rate)), node("td",number(s.unknown)),
        node("td",s.overlap ?? "—"), node("td",s.extraHits ?? "—"), node("td",all));
      $("pattern-totals").append(tr);
    }
    summary.onclick=()=>{
      const lines=[["開始日","終了日","営業日数","データ区分","条件版","候補枠","延べ候補","的中","評価済み","的中率",
        "未評価・不明","現行と重複","追加的中","条件一致全件","全件的中","全件評価済み","全件的中率"]];
      for (const [key,s] of Object.entries(totals)) {
        lines.push([recorded[0].session,recorded.at(-1).session,recorded.length,recorded[0].data_grade,
          recorded[0].strategy_version,patternLabels[key] || "現行候補",s.candidates,s.hits,s.evaluated,s.hit_rate,
          s.unknown,s.overlap,s.extraHits,s.allCount,s.allHits,s.allValid,s.allRate]);
      }
      saveCsv(lines.map(line=>line.map(csvCell).join(",")),prefix+"_比較表.csv");
    };
    const dates=$("pattern-date"), group=$("pattern-group"), previous=group.value;
    group.replaceChildren();
    for (const key of keys) {
      const option=node("option",patternLabels[key]);option.value=key;group.append(option);
    }
    if (keys.includes(previous)) group.value=previous;
    dates.replaceChildren();
    for (const day of [...recorded].reverse()) dates.append(node("option",day.session));
    function showRows() {
      const day=recorded.find(d => d.session===dates.value);
      const rows=day.pattern_watch[group.value].rows, body=$("pattern-rows");
      body.replaceChildren();
      for (const row of rows) {
        const tr=node("tr"), company=node("td");
        company.append(node("strong",row.symbol),node("small",row.name));
        if (group.value==="D") company.append(node("small","B "+row.rank_b+"位 ／ C "+row.rank_c+"位"));
        if (group.value==="F") company.append(node("small","出来高 "+row.rel_volume_20d.toFixed(2)+
          "倍 ／ 5日騰落率 "+signedPercent(row.ret_5d)+" ／ 20日高値比 "+(row.high_distance_20d*100).toFixed(4)+"%"));
        if (group.value==="B2") company.append(node("small","B "+row.rank_b+"位 ／ 最大出来高日 "+
          signedPercent(row.peak_day_return)+" ／ 直近5倍以上 "+(row.last_surge_age===0?"当日":row.last_surge_age+"営業日前")));
        const result=row.hit===true?"的中":row.hit===false?"不的中":outcomeLabel[row.outcome_status] || "不明";
        tr.append(node("td",row.rank),company,node("td",row.baseline_selected?"重複":"別枠のみ"),
          node("td",signedPercent(row.high_return)),node("td",result,row.hit?"positive":""));
        body.append(tr);
      }
      if (!rows.length) {
        const tr=node("tr"), td=node("td","この日は該当銘柄がありません。");
        td.colSpan=5;tr.append(td);body.append(tr);
      }
    }
    dates.onchange=group.onchange=showRows;
    showRows();
    $("pattern-csv").onclick=()=>{
      const lines=[["候補日","翌営業日","データ区分","条件版","仮説","順位","コード","銘柄名","現行と重複","判定状態","的中","翌日高値上昇率","D・B2選出時のB順位","D選出時のC順位","B2最大出来高日の騰落率","B2直近5倍以上からの営業日数","F出来高倍率","F5日騰落率","F20日高値比"]];
      for (const day of recorded) {
        for (const key of keys) {
          for (const row of day.pattern_watch[key].rows) lines.push([day.session,day.next_session,day.data_grade,day.strategy_version,
            patternLabels[key],row.rank,row.symbol,row.name,row.baseline_selected,row.outcome_status,row.hit,row.high_return,
            row.rank_b,row.rank_c,row.peak_day_return,row.last_surge_age,row.rel_volume_20d,row.ret_5d,row.high_distance_20d]);
        }
      }
      saveCsv(lines.map(line=>line.map(csvCell).join(",")),prefix+"_仮説別候補.csv");
    };
  }

  function drawChart(days) {
    $("chart").replaceChildren();
    if (!days.length) { $("chart").append(node("p","この期間には保存データがありません。","empty")); return; }
    const ns="http://www.w3.org/2000/svg", width=Math.max(600,days.length*44), height=215, bottom=180, top=18;
    const svg=document.createElementNS(ns,"svg"); svg.setAttribute("viewBox",`0 0 ${width} ${height}`);
    svg.setAttribute("role","img"); svg.setAttribute("aria-label","日別の的中、不的中のうち終値下落、その他の不的中、未評価件数。数値は下の日次一覧でも確認できます。");
    if (days.length>16) svg.style.minWidth=width+"px";
    const make=(tag,attributes,label)=>{const e=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attributes))e.setAttribute(k,v);if(label!=null)e.textContent=label;svg.append(e);return e;};
    const maximum=Math.max(1,...days.map(d=>d.stats.candidates));
    for(let i=0;i<=4;i++){const y=bottom-(bottom-top)*i/4;make("line",{x1:35,x2:width-12,y1:y,y2:y,stroke:"#e7edf1"});make("text",{x:26,y:y+3,"text-anchor":"end"},String(Math.round(maximum*i/4)));}
    const spacing=(width-55)/days.length, barWidth=Math.min(28,spacing*.6);
    days.forEach((day,i)=>{
      const s=stats([day]);s.other_misses=s.misses-s.negative_misses;
      const x=40+i*spacing+(spacing-barWidth)/2;let y=bottom;
      for(const [key,color] of [["hits","#099788"],["negative_misses","#b34b54"],["other_misses","#8ba3b9"],["unknown","#e0e7ee"]]){
        const h=s[key]/maximum*(bottom-top);y-=h;const rect=make("rect",{x,y,width:barWidth,height:h,fill:color,rx:2});
        const title=document.createElementNS(ns,"title");title.textContent=`${day.session}：的中 ${s.hits} / 不的中 ${s.misses}（終値下落 ${s.negative_misses}、最大 ${signedPercent(s.worst_miss_close_return)}） / 未評価・不明 ${s.unknown}`;rect.append(title);
      }
      if(days.length<=16||i%Math.ceil(days.length/12)===0)make("text",{x:x+barWidth/2,y:202,"text-anchor":"middle"},day.session.slice(5).replace("-","/"));
    });
    $("chart").append(svg);
  }

  function renderDetails(day) {
    $("candidates").replaceChildren();
    if(!day){text("details-heading","銘柄別の結果");text("detail-note","表示する候補日がありません。");return;}
    text("details-heading",day.session+" の候補");
    text("detail-note",`${gradeLabel[day.data_grade]} · 価格基準 ${day.strategy_version} · ${day.candidates.length}銘柄。日次一覧の候補日を押すと切り替わります。`);
    const query=$("search").value.trim().toLowerCase();
    const declinesOnly=$("negative-only").checked;
    const rows=day.candidates.filter(r=>(r.symbol+" "+r.name).toLowerCase().includes(query)&&(!declinesOnly||negativeMiss(r)));
    if(declinesOnly)rows.sort((a,b)=>a.close_return-b.close_return);
    for(const r of rows){
      const tr=node("tr",null,negativeMiss(r)?"decline-row":""), company=node("td");company.append(node("strong",r.symbol),node("small",r.name));tr.append(company);
      tr.append(node("td",marketLabel[r.market]||r.market),node("td",stageLabel[r.stage]||r.stage));
      tr.append(node("td",percent(r.high_return),r.high_return!=null ? r.high_return>=0 ? "positive":"negative" : ""));
      tr.append(node("td",signedPercent(r.close_return),Number.isFinite(r.close_return)?r.close_return<0?"negative close-return":"positive close-return":"muted"));
      const verdict=node("td");verdict.append(node("span",r.hit===true?"的中":negativeMiss(r)?"不的中・下落":r.hit===false?"不的中":outcomeLabel[r.outcome_status]||"不明",r.hit===true?"badge hit":negativeMiss(r)?"badge decline":r.hit===false?"badge":"badge pending"));
      tr.append(verdict,node("td",executionLabel[r.execution_status]||r.execution_status));$("candidates").append(tr);
    }
    if(!rows.length){const tr=node("tr"),td=node("td",day.candidates.length?declinesOnly?"選択日の条件に合う不的中・下落銘柄はありません。終値不明や評価待ちは含めません。":"検索に一致する銘柄はありません。":"候補ゼロ。抽出処理は完了しています。");td.colSpan=7;tr.append(td);$("candidates").append(tr);}
  }

  function render() {
    const all=data.days.filter(d=>cohortKey(d)===cohort).sort((a,b)=>a.session.localeCompare(b.session));
    const latest=all.at(-1), days=filterDays(all,cohort,$("start").value,$("end").value), sum=stats(days);
    text("updated",timestamp(data.updated_at));
    const grade=latest?.data_grade, threshold=latest?.threshold ?? .1;
    const note=grade==="synthetic" ? "合成データのデモです。表示件数・的中率は実市場の予測成績ではありません。" : grade==="reconstructed" ? "再構成データによる事後の参考集計です。事前予測の的中率としては扱いません。" : "保存済みの価格基準候補を表示しています。事前予測への算入可否は実行時点・データ品質によります。";
    text("notice",latest ? note : "保存データがありません。日次処理後に更新されます。");$("notice").className="notice"+(grade==="synthetic"?" demo":"");
    if(latest){
      text("latest-heading",latest.session+" の候補");text("latest-count",number(latest.stats.candidates));
      text("latest-description",`${latest.next_session?latest.next_session+"（翌営業日）":"翌営業日未保存"} の上昇候補 · 価格基準 ${latest.strategy_version} · ${latest.batch_status}${latest.missing_target_count?" / 欠損 "+latest.missing_target_count+"銘柄":""}`);
      text("latest-status",latest.result_saved ? `翌日結果：保存済み（不明 ${latest.stats.unknown}件）` : "翌日結果：評価待ち");
      $("latest-csv").disabled=false;$("latest-csv").onclick=()=>download(latest,false);
    }else{text("latest-count","—");text("latest-description","—");text("latest-status","—");$("latest-csv").disabled=true;}
    text("metric-definition",`翌日高値で${(threshold*100).toFixed(0)}%以上上昇`);text("rate",percent(sum.hit_rate));
    text("candidate-total",number(sum.candidates));text("available-days",`保存済み ${days.length}営業日分`);
    text("hit-total",`${sum.hits} / ${sum.evaluated}`);text("miss-total",number(sum.misses));text("unknown-total",number(sum.unknown));
    text("negative-total",number(sum.negative_misses));
    text("negative-note",`最大下落 ${signedPercent(sum.worst_miss_close_return)}（終値） / 終値不明 ${sum.misses_close_unknown}件`);
    $("price-bands").replaceChildren();
    for (const [key, s] of Object.entries(priceBandStats(days))) {
      const tr=node("tr");
      tr.append(node("td",priceBandLabels[key]),node("td",number(s.candidates)),node("td",`${s.hits} / ${s.evaluated}`),
        node("td",number(s.misses)),node("td",number(s.unknown)),node("td",percent(s.hit_rate)));
      $("price-bands").append(tr);
    }
    renderHorizons(days,threshold);
    renderPatterns(days);
    drawChart(days);
    const hitEnd=sum.candidates?sum.hits/sum.candidates*360:0, negativeEnd=sum.candidates?(sum.hits+sum.negative_misses)/sum.candidates*360:0, missEnd=sum.candidates?(sum.hits+sum.misses)/sum.candidates*360:0;
    $("donut").style.background=`conic-gradient(#099788 0deg ${hitEnd}deg,#b34b54 ${hitEnd}deg ${negativeEnd}deg,#8ba3b9 ${negativeEnd}deg ${missEnd}deg,#e0e7ee ${missEnd}deg 360deg)`;
    $("donut-label").replaceChildren(node("span",percent(sum.hit_rate)),node("small","評価済みの的中率"));
    text("period-note",`的中 ${sum.hits} / 不的中 ${sum.misses}（終値下落 ${sum.negative_misses}） / 未評価・不明 ${sum.unknown}。不的中の終値不明 ${sum.misses_close_unknown}件。`);
    text("range-label",`${$("start").value} — ${$("end").value}`);$("empty").hidden=days.length!==0;$("history").replaceChildren();
    for(const day of [...days].reverse()){
      const s=stats([day]);
      const tr=node("tr"), dateCell=node("td"), pick=node("button",day.session,"session-button");
      pick.onclick=()=>{selected=day;renderDetails(day);};dateCell.append(pick,node("small","→ "+(day.next_session||"翌営業日未保存")));tr.append(dateCell);
      tr.append(node("td",number(day.stats.candidates)),node("td",`${day.stats.hits} / ${day.stats.evaluated}`),node("td",percent(day.stats.hit_rate)));
      const decline=node("td");decline.append(node("strong",`${s.negative_misses} / ${s.misses}`,s.negative_misses?"negative":""),node("small",`最大 ${signedPercent(s.worst_miss_close_return)} / 終値不明 ${s.misses_close_unknown}`));tr.append(decline);
      const status=node("td");status.append(node("span",day.result_saved?"保存済み":"評価待ち",day.result_saved?"badge hit":"badge pending"));
      if(day.stats.unknown)status.append(node("small",`未評価・不明 ${day.stats.unknown}件`));tr.append(status);
      const files=node("td"),candidate=node("button","候補CSV","table-action"),outcome=node("button","結果CSV","table-action");candidate.onclick=()=>download(day,false);outcome.disabled=!day.result_saved;outcome.onclick=()=>download(day,true);files.append(candidate,outcome);tr.append(files);$("history").append(tr);
    }
    if(!selected||!days.includes(selected))selected=days.at(-1);renderDetails(selected);
  }

  function setPeriod(value) {
    period=value;
    const latest=data.days.filter(d=>cohortKey(d)===cohort).map(d=>d.session).sort().at(-1);
    if(value!=="custom"&&latest){$("end").value=latest;$("start").value=shiftDate(latest,1-Number(value));}
    for(const button of document.querySelectorAll("[data-period]")){const active=button.dataset.period===String(value);button.classList.toggle("active",active);button.setAttribute("aria-pressed",String(active));}
    render();
  }
  async function load() {
    try{
      const response=await fetch("./data/dashboard.json",{cache:"no-store"});if(!response.ok)throw Error("load");data=await response.json();
      if(data.schema_version!==1||!Array.isArray(data.days))throw Error("schema");
      const groups=new Map(data.days.map(d=>[cohortKey(d),d]));
      for(const [key,day] of groups){const eligibility=["observed","vendor_pit"].includes(day.data_grade)?(day.prediction_eligible?"・事前予測":"・事後集計"):"";const option=node("option",`${gradeLabel[day.data_grade]}${eligibility} / ${day.strategy_version} / 高値${day.threshold*100}%`);option.value=key;$("cohort").append(option);}
      cohort=data.days.length?cohortKey(data.days.at(-1)):undefined;$("cohort").value=cohort||"";
      $("cohort").onchange=()=>{cohort=$("cohort").value;selected=null;setPeriod(period);};
      for(const button of document.querySelectorAll("[data-period]"))button.onclick=()=>setPeriod(button.dataset.period);
      for(const id of ["start","end"])$(id).onchange=()=>setPeriod("custom");
      $("search").oninput=()=>renderDetails(selected);$("negative-only").onchange=()=>renderDetails(selected);setPeriod(30);
    }catch(error){text("notice","保存データを読み込めませんでした。HTTPで開いているか、公開用データの配置を確認してください。前回の集計値として表示はしません。");$("notice").className="notice error";}
  }
  load();
})();
