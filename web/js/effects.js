/* 卡拉OK特效函數庫：「用函數名稱啟動」——不用寫模板語法，選一個特效（或打「彈跳(高度=20)」）就產生 Aegisub 卡拉OK模板並套用。
 *
 * 每個特效＝{ 名稱, 分類, 說明, 參數[], 模板(參數) → 卡拉OK模板行 }。套用時：
 *   1. 沒有 \k 的行先自動拆成一字一音節；2. 插入（或更新）這個特效的模板行（註解行，演員欄寫「特效:名稱」）；
 *   3. 用卡拉OK模板執行器產生 fx 行。想學進階寫法的人，可以在字幕格裡直接看到、修改這些模板行。
 * 其他「工具函數」（時間平移、自動前導、清除標籤、雙語字幕、KTV 雙行…）也用同一套指令呼叫。 */
(function (SC) {
  const FX = (SC.FX = {});
  const A = SC.ASS, K = SC.Kara, T = SC.Templater;
  const C = (hex) => A.tagColor(hex);

  // ------------------------------------------------------------ 中文顏色名稱
  FX.COLORS = { 紅: '#FF3030', 紅色: '#FF3030', 橙: '#FF8A00', 橘: '#FF8A00', 橘色: '#FF8A00', 黃: '#FFE000', 黃色: '#FFE000', 綠: '#2EDC5A', 綠色: '#2EDC5A',
    藍: '#1E90FF', 藍色: '#1E90FF', 天藍: '#4FC8FF', 青: '#00E5E5', 紫: '#A050FF', 紫色: '#A050FF', 粉紅: '#FF5FA8', 粉: '#FF7FBF', 桃紅: '#FF2D8A', 白: '#FFFFFF',
    白色: '#FFFFFF', 黑: '#000000', 黑色: '#000000', 灰: '#808080', 金: '#FFC83D', 金色: '#FFC83D', 銀: '#C8D0DC', 深藍: '#102060', 酒紅: '#8A1030' };
  FX.color = function (v, def) {
    if (v === undefined || v === null || v === '') return def;
    v = String(v).trim();
    if (FX.COLORS[v]) return FX.COLORS[v];
    if (/^#?[0-9a-f]{6}$/i.test(v)) return '#' + v.replace('#', '').toUpperCase();
    if (/^#?[0-9a-f]{3}$/i.test(v)) return '#' + v.replace('#', '').split('').map((c) => c + c).join('').toUpperCase();
    if (/^&H/i.test(v)) return A.toHex(v);
    return def;
  };

  // ------------------------------------------------------------ 共用參數
  const P = {
    unsung: { k: '未唱顏色', type: 'color', def: '#FFFFFF', desc: '還沒唱到的字的顏色' },
    sung: { k: '唱過顏色', type: 'color', def: '#3CC8FF', desc: '唱到、唱過的字的顏色' },
    outline: { k: '外框顏色', type: 'color', def: '#10204A', desc: '字的外框（描邊）顏色' },
    sungOutline: { k: '唱過外框', type: 'color', def: '#FFFFFF', desc: '唱過的字的外框顏色' },
    lead: { k: '提前顯示', type: 'num', def: 600, min: 0, max: 3000, step: 50, unit: '毫秒', desc: '每一句在開始唱之前多久先出現' },
    leadout: { k: '延後消失', type: 'num', def: 300, min: 0, max: 3000, step: 50, unit: '毫秒', desc: '唱完之後多久才消失' },
    fade: { k: '淡入淡出', type: 'num', def: 200, min: 0, max: 1500, step: 50, unit: '毫秒', desc: '出現與消失時的淡入淡出時間' },
  };
  const COMMON = [P.unsung, P.sung, P.outline, P.lead, P.leadout, P.fade];
  const num = (k, def, min, max, step, unit, desc) => ({ k, type: 'num', def, min, max, step: step || 1, unit: unit || '', desc: desc || '' });

  // 一般「音節」特效的外殼：整句提前出現、每個字定位在原位置，inner 是唱到時的變化（時間已經加上提前量）
  function sylBase(p, inner, extra, layer) {
    const L = p.提前顯示, O = p.延後消失, F = p.淡入淡出;
    return { mods: 'template syl noblank', layer: layer || 0,
      text: '!retime("line",' + -L + ',' + O + ')!{\\an5\\pos($center,$middle)\\fad(' + F + ',' + F + ')\\1c' + C(p.未唱顏色) + '\\3c' + C(p.外框顏色) + (extra || '') + inner + '}' };
  }
  // 時間標記：S＝開始唱、M＝唱到一半、E＝唱完（都已經加上提前顯示的時間）
  const S = (p, d) => '!$start+' + (p.提前顯示 + (d || 0)) + '!';
  const M = (p, d) => '!$mid+' + (p.提前顯示 + (d || 0)) + '!';
  const E = (p, d) => '!$end+' + (p.提前顯示 + (d || 0)) + '!';
  const sungNow = (p) => '\\t(' + S(p) + ',' + S(p, 1) + ',\\1c' + C(p.唱過顏色) + ')';

  // ------------------------------------------------------------ 特效清單
  FX.LIST = [
    // ===== 卡拉OK填色
    { id: 'kf', name: '經典填色', cat: '卡拉OK填色', desc: 'KTV 最常見：字由左到右依歌聲慢慢填上顏色。', params: [...COMMON, { k: '填色方式', type: 'select', def: '漸填', options: ['漸填', '瞬間', '外框'], desc: '漸填＝\\kf、瞬間＝\\k、外框＝\\ko' }],
      templates: (p) => {
        const tag = p.填色方式 === '瞬間' ? 'k' : p.填色方式 === '外框' ? 'ko' : 'kf';
        return [
          { mods: 'template pre-line fill', text: '!retime("line",' + -p.提前顯示 + ',' + p.延後消失 + ')!{\\fad(' + p.淡入淡出 + ',' + p.淡入淡出 + ')\\k' + Math.round(p.提前顯示 / 10) + '\\1c' + C(p.唱過顏色) + '\\2c' + C(p.未唱顏色) + '\\3c' + C(p.外框顏色) + '}' },
          { mods: 'template line fill', text: '{\\' + tag + '!math.floor($sdur/10+0.5)!}' },
        ];
      } },
    { id: 'wipe', name: 'KTV掃光', cat: '卡拉OK填色', desc: '唱過的顏色像光一樣平滑掃過整句，外框也一起換色（雙層字）。', params: [...COMMON, P.sungOutline],
      templates: (p) => {
        const L = p.提前顯示, O = p.延後消失, F = p.淡入淡出;
        return [
          { mods: 'code once', text: 'ktvclip = function(L){ var x0 = Math.round(orgline.left - 40), y0 = 0, y1 = meta.res_y; var s = "\\\\clip(" + x0 + "," + y0 + "," + x0 + "," + y1 + ")"; for (var k = 0; k < orgline.kara.length; k++) { var y = orgline.kara[k]; s += "\\\\t(" + (y.start_time + L) + "," + (y.end_time + L) + ",\\\\clip(" + x0 + "," + y0 + "," + Math.round(orgline.left + y.right + 2) + "," + y1 + "))"; } return s; }' },
          { mods: 'template pre-line', layer: 0, text: '!retime("line",' + -L + ',' + O + ')!{\\fad(' + F + ',' + F + ')\\1c' + C(p.未唱顏色) + '\\3c' + C(p.外框顏色) + '}' },
          { mods: 'template pre-line', layer: 1, text: '!retime("line",' + -L + ',' + O + ')!{\\fad(' + F + ',' + F + ')\\1c' + C(p.唱過顏色) + '\\3c' + C(p.唱過外框) + '!ktvclip(' + L + ')!}' },
        ];
      } },
    { id: 'gradient', name: '漸變色', cat: '卡拉OK填色', desc: '每個字在唱的時間內，顏色慢慢由未唱色變成唱過色。', params: [...COMMON],
      templates: (p) => [sylBase(p, '\\t(' + S(p) + ',' + E(p) + ',\\1c' + C(p.唱過顏色) + ')')] },
    { id: 'rainbow', name: '彩虹', cat: '卡拉OK填色', desc: '唱到的字依序變成彩虹的顏色。', params: [...COMMON.filter((x) => x !== P.sung), num('色階間距', 28, 5, 120, 1, '度', '相鄰兩個字的顏色差多少'), num('飽和度', 0.85, 0.1, 1, 0.05)],
      templates: (p) => [sylBase(p, '\\t(' + S(p) + ',' + S(p, 1) + ',\\1c!hsv($si*' + p.色階間距 + ',' + p.飽和度 + ',1)!)')] },
    { id: 'outline', name: '粗框強調', cat: '卡拉OK填色', desc: '唱到的字外框變粗並換顏色，唱完恢復。', params: [...COMMON, P.sungOutline, num('外框粗細', 8, 1, 30, 1, '像素')],
      templates: (p) => [sylBase(p, '\\t(' + S(p) + ',' + M(p) + ',\\bord' + p.外框粗細 + '\\3c' + C(p.唱過外框) + '\\1c' + C(p.唱過顏色) + ')\\t(' + M(p) + ',' + E(p) + ',\\bord!line.styleref.Outline!)')] },

    // ===== 字的動作
    { id: 'bounce', name: '彈跳', cat: '字的動作', desc: '唱到的字往上跳一下再落下。', params: [...COMMON, num('高度', 22, 2, 200, 1, '像素', '跳多高')],
      templates: (p) => [sylBase(p, '\\org(!$center-10000!,$middle)' + sungNow(p) + '\\t(' + S(p) + ',' + M(p) + ',0.6,\\frz' + (Math.asin(Math.min(0.9, p.高度 / 10000)) * 180 / Math.PI).toFixed(4) + ')\\t(' + M(p) + ',' + E(p) + ',1.6,\\frz0)')] },
    { id: 'pop', name: '放大縮小', cat: '字的動作', desc: '唱到的字放大再縮回原來大小。', params: [...COMMON, num('放大比例', 140, 100, 300, 5, '%')],
      templates: (p) => [sylBase(p, sungNow(p) + '\\t(' + S(p) + ',' + M(p) + ',\\fscx' + p.放大比例 + '\\fscy' + p.放大比例 + ')\\t(' + M(p) + ',' + E(p) + ',\\fscx100\\fscy100)')] },
    { id: 'heartbeat', name: '心跳', cat: '字的動作', desc: '唱到的字像心跳一樣「怦怦」跳兩下。', params: [...COMMON, num('放大比例', 125, 100, 200, 5, '%')],
      templates: (p) => {
        const s = p.放大比例, q = (k) => '!$start+' + p.提前顯示 + '+$dur*' + k + '!';
        return [sylBase(p, sungNow(p) + '\\t(' + q(0) + ',' + q(0.2) + ',\\fscx' + s + '\\fscy' + s + ')\\t(' + q(0.2) + ',' + q(0.4) + ',\\fscx100\\fscy100)\\t(' + q(0.45) + ',' + q(0.65) + ',\\fscx' + s + '\\fscy' + s + ')\\t(' + q(0.65) + ',' + q(0.9) + ',\\fscx100\\fscy100)')];
      } },
    { id: 'stretch', name: '拉長', cat: '字的動作', desc: '唱到的字橫向拉長再恢復。', params: [...COMMON, num('拉長比例', 160, 100, 300, 5, '%')],
      templates: (p) => [sylBase(p, sungNow(p) + '\\t(' + S(p) + ',' + M(p) + ',\\fscx' + p.拉長比例 + ')\\t(' + M(p) + ',' + E(p) + ',\\fscx100)')] },
    { id: 'spin', name: '旋轉', cat: '字的動作', desc: '唱到的字原地轉一圈。', params: [...COMMON, num('圈數', 1, 1, 5, 1, '圈'), { k: '方向', type: 'select', def: '逆時針', options: ['逆時針', '順時針'] }],
      templates: (p) => [sylBase(p, sungNow(p) + '\\t(' + S(p) + ',' + E(p) + ',\\frz' + (p.方向 === '順時針' ? -360 : 360) * p.圈數 + ')')] },
    { id: 'flip', name: '3D翻轉', cat: '字的動作', desc: '唱到的字像卡片一樣立體翻一圈。', params: [...COMMON, { k: '翻轉軸', type: 'select', def: '左右', options: ['左右', '上下'] }],
      templates: (p) => [sylBase(p, sungNow(p) + '\\t(' + S(p) + ',' + E(p) + ',\\' + (p.翻轉軸 === '上下' ? 'frx' : 'fry') + '360)')] },
    { id: 'wave', name: '波浪', cat: '字的動作', desc: '整句字像波浪一樣一直上下起伏，唱到的字變色。', params: [...COMMON, num('幅度', 10, 1, 60, 1, '像素'), num('速度', 900, 200, 4000, 50, '毫秒', '起伏一次多久')],
      templates: (p) => {
        const ang = (Math.asin(Math.min(0.9, p.幅度 / 10000)) * 180 / Math.PI).toFixed(4);
        return [sylBase(p, '\\org(!$center-10000!,$middle)\\frz-' + ang + sungNow(p) + '!oscillate("\\\\frz",-' + ang + ',' + ang + ',' + p.速度 + ',($si*' + Math.round(p.速度 / 8) + ')%' + p.速度 + ',$ldur+' + (p.提前顯示 + p.延後消失) + ')!')];
      } },
    { id: 'shake', name: '震動', cat: '字的動作', desc: '唱到的字快速抖動，像在搖滾！', params: [...COMMON, num('幅度', 5, 1, 40, 1, '像素'), num('次數', 6, 2, 20, 1, '次')],
      templates: (p) => {
        const L = p.提前顯示, O = p.延後消失, F = p.淡入淡出, a = p.幅度;
        return [
          { mods: 'template syl noblank', layer: 0, text: '!retime("line",' + -L + ',' + O + ')!{\\an5\\pos($center,$middle)\\fad(' + F + ',' + F + ')\\1c' + C(p.未唱顏色) + '\\3c' + C(p.外框顏色) + '\\t(' + S(p) + ',' + S(p) + ',\\alpha&HFF&\\1c' + C(p.唱過顏色) + ')\\t(' + E(p) + ',' + E(p) + ',\\alpha&H00&)}' },
          { mods: 'template syl noblank loop ' + p.次數, layer: 1, text: '!retime("sylpct",(j-1)*100/maxj,j*100/maxj)!{\\an5\\pos(!$center+rand(-' + a + ',' + a + ')!,!$middle+rand(-' + a + ',' + a + ')!)\\1c' + C(p.唱過顏色) + '\\3c' + C(p.外框顏色) + '}' },
        ];
      } },
    { id: 'glow', name: '發光', cat: '光影', desc: '唱到的字周圍亮起柔和的光暈。', params: [...COMMON, { k: '光的顏色', type: 'color', def: '#7FE3FF' }, num('光暈大小', 10, 2, 40, 1, '像素')],
      templates: (p) => {
        const L = p.提前顯示, O = p.延後消失, F = p.淡入淡出;
        return [
          { mods: 'template syl noblank', layer: 0, text: '!retime("line",' + -L + ',' + O + ')!{\\an5\\pos($center,$middle)\\fad(' + F + ',' + F + ')\\1a&HFF&\\3c' + C(p.光的顏色) + '\\bord' + p.光暈大小 + '\\blur' + p.光暈大小 + '\\shad0\\alpha&HFF&\\t(' + S(p) + ',' + M(p) + ',\\alpha&H30&\\1a&HFF&)\\t(' + E(p) + ',' + E(p, 400) + ',\\alpha&HFF&\\1a&HFF&)}' },
          sylBase(p, sungNow(p), '', 1),
        ];
      } },
    { id: 'neon', name: '霓虹燈', cat: '光影', desc: '字像霓虹燈管一樣發光，唱到時閃爍幾下。', params: [...COMMON.filter((x) => x !== P.outline), { k: '燈管顏色', type: 'color', def: '#FF3DB8' }],
      templates: (p) => {
        const S0 = (k) => '!$start+' + p.提前顯示 + '+' + k + '!';
        return [sylBase(p, '\\3c' + C(p.燈管顏色) + '\\bord3\\blur3' + sungNow(p) + '\\t(' + S0(0) + ',' + S0(60) + ',\\alpha&HA0&)\\t(' + S0(60) + ',' + S0(120) + ',\\alpha&H00&)\\t(' + S0(160) + ',' + S0(220) + ',\\alpha&H90&)\\t(' + S0(220) + ',' + S0(300) + ',\\alpha&H00&\\blur5\\bord5)')];
      } },
    { id: 'focus', name: '模糊對焦', cat: '光影', desc: '還沒唱的字是模糊的，唱到時瞬間變清楚。', params: [...COMMON, num('模糊程度', 6, 1, 20, 1)],
      templates: (p) => [sylBase(p, '\\blur' + p.模糊程度 + '\\t(' + S(p) + ',' + M(p) + ',\\blur0\\1c' + C(p.唱過顏色) + ')')] },
    { id: 'shadow', name: '立體陰影', cat: '光影', desc: '唱到的字浮起來，下面出現長長的陰影。', params: [...COMMON, num('陰影距離', 6, 1, 30, 1, '像素')],
      templates: (p) => [sylBase(p, '\\shad0\\4c&H000000&' + sungNow(p) + '\\t(' + S(p) + ',' + M(p) + ',\\shad' + p.陰影距離 + '\\fscx112\\fscy112)\\t(' + M(p) + ',' + E(p) + ',\\fscx100\\fscy100)')] },

    // ===== 進場
    { id: 'typewriter', name: '打字機', cat: '進場', desc: '字在唱到的那一刻才一個一個打出來。', params: [P.sung, P.outline, P.leadout, P.fade],
      templates: (p) => [{ mods: 'template syl noblank', text: '!retime("set",orgline.start_time+$start,orgline.end_time+' + p.延後消失 + ')!{\\an5\\pos($center,$middle)\\fad(60,' + p.淡入淡出 + ')\\1c' + C(p.唱過顏色) + '\\3c' + C(p.外框顏色) + '}' }] },
    { id: 'rise', name: '淡入浮現', cat: '進場', desc: '每個字在快唱到時，從下面輕輕浮上來。', params: [P.unsung, P.sung, P.outline, P.leadout, P.fade, num('浮起距離', 24, 0, 200, 1, '像素'), num('提早浮現', 350, 50, 2000, 50, '毫秒')],
      templates: (p) => [{ mods: 'template syl noblank', text: '!retime("set",orgline.start_time+$start-' + p.提早浮現 + ',orgline.end_time+' + p.延後消失 + ')!{\\an5\\move($center,!$middle+' + p.浮起距離 + '!,$center,$middle,0,' + p.提早浮現 + ')\\fad(' + p.提早浮現 + ',' + p.淡入淡出 + ')\\1c' + C(p.未唱顏色) + '\\3c' + C(p.外框顏色) + '\\t(' + p.提早浮現 + ',' + (p.提早浮現 + 1) + ',\\1c' + C(p.唱過顏色) + ')}' }] },
    { id: 'flyin', name: '依序飛入', cat: '進場', desc: '每一句出現時，字一個接一個從下方（或上方、左右）飛進來。', params: [...COMMON, num('飛行距離', 90, 10, 600, 5, '像素'), num('間隔', 45, 0, 300, 5, '毫秒', '每個字比前一個字晚多久'), { k: '方向', type: 'select', def: '下方', options: ['下方', '上方', '左方', '右方'] }],
      templates: (p) => {
        const d = p.飛行距離, dx = p.方向 === '左方' ? -d : p.方向 === '右方' ? d : 0, dy = p.方向 === '下方' ? d : p.方向 === '上方' ? -d : 0;
        const t0 = '!($si-1)*' + p.間隔 + '!', t1 = '!($si-1)*' + p.間隔 + '+320!';
        return [{ mods: 'template syl noblank', text: '!retime("line",' + -p.提前顯示 + ',' + p.延後消失 + ')!{\\an5\\move(!$center+' + dx + '!,!$middle+' + dy + '!,$center,$middle,' + t0 + ',' + t1 + ')\\alpha&HFF&\\t(' + t0 + ',' + t1 + ',\\alpha&H00&)\\fad(0,' + p.淡入淡出 + ')\\1c' + C(p.未唱顏色) + '\\3c' + C(p.外框顏色) + sungNow(p) + '}' }];
      } },
    { id: 'zoomin', name: '縮放登場', cat: '進場', desc: '每一句出現時，字從小變大依序冒出來。', params: [...COMMON, num('間隔', 40, 0, 300, 5, '毫秒')],
      templates: (p) => {
        const t0 = '!($si-1)*' + p.間隔 + '!', t1 = '!($si-1)*' + p.間隔 + '+260!';
        return [sylBase(p, '\\fscx0\\fscy0\\t(' + t0 + ',' + t1 + ',\\fscx115\\fscy115)\\t(' + t1 + ',!($si-1)*' + p.間隔 + '+380!,\\fscx100\\fscy100)' + sungNow(p))];
      } },
    { id: 'drop', name: '從天而降', cat: '進場', desc: '字在唱到前從上方掉下來，落到位置。', params: [P.unsung, P.sung, P.outline, P.leadout, P.fade, num('掉落高度', 120, 10, 800, 5, '像素'), num('掉落時間', 300, 50, 2000, 50, '毫秒')],
      templates: (p) => [{ mods: 'template syl noblank', text: '!retime("set",orgline.start_time+$start-' + p.掉落時間 + ',orgline.end_time+' + p.延後消失 + ')!{\\an5\\move($center,!$middle-' + p.掉落高度 + '!,$center,$middle,0,' + p.掉落時間 + ')\\fad(120,' + p.淡入淡出 + ')\\1c' + C(p.未唱顏色) + '\\3c' + C(p.外框顏色) + '\\t(' + p.掉落時間 + ',' + (p.掉落時間 + 1) + ',\\1c' + C(p.唱過顏色) + ')}' }] },

    // ===== 退場
    { id: 'scatter', name: '唱完散開', cat: '退場', desc: '每個字唱完就化成碎片往四周飄散。', params: [...COMMON, num('散開距離', 40, 5, 300, 1, '像素'), num('碎片數', 4, 2, 10, 1), num('飄散時間', 700, 100, 3000, 50, '毫秒')],
      templates: (p) => {
        const n = p.碎片數, a = Math.round(255 - 255 / n).toString(16).toUpperCase().padStart(2, '0'), r = p.散開距離;
        return [
          { mods: 'template syl noblank', layer: 0, text: '!retime("start2syl",' + -p.提前顯示 + ',0)!{\\an5\\pos($center,$middle)\\fad(' + p.淡入淡出 + ',0)\\1c' + C(p.未唱顏色) + '\\3c' + C(p.外框顏色) + '}' },
          { mods: 'template syl noblank', layer: 0, text: '!retime("syl",0,0)!{\\an5\\pos($center,$middle)\\1c' + C(p.唱過顏色) + '\\3c' + C(p.外框顏色) + '}' },
          { mods: 'template syl noblank loop ' + n, layer: 1, text: '!retime("postsyl",0,' + p.飄散時間 + ')!{\\an5\\move($center,$middle,!$center+rand(-' + r + ',' + r + ')!,!$middle+rand(-' + r + ',' + r + ')!)\\1c' + C(p.唱過顏色) + '\\3c' + C(p.外框顏色) + '\\alpha&H' + a + '&\\t(\\alpha&HFF&\\blur3)}' },
        ];
      } },
    { id: 'flyup', name: '唱完飛走', cat: '退場', desc: '每個字唱完就往上飄走並淡出。', params: [...COMMON, num('飛行距離', 80, 5, 400, 5, '像素'), num('飛行時間', 600, 100, 3000, 50, '毫秒')],
      templates: (p) => [
        { mods: 'template syl noblank', text: '!retime("start2syl",' + -p.提前顯示 + ',0)!{\\an5\\pos($center,$middle)\\fad(' + p.淡入淡出 + ',0)\\1c' + C(p.未唱顏色) + '\\3c' + C(p.外框顏色) + '}' },
        { mods: 'template syl noblank', text: '!retime("syl",0,' + p.飛行時間 + ')!{\\an5\\move($center,$middle,$center,!$middle-' + p.飛行距離 + '!,$dur,!$dur+' + p.飛行時間 + '!)\\1c' + C(p.唱過顏色) + '\\3c' + C(p.外框顏色) + '\\t($dur,!$dur+' + p.飛行時間 + '!,\\alpha&HFF&)}' },
      ] },

    // ===== 裝飾
    { id: 'hearts', name: '愛心飄飄', cat: '裝飾', desc: '唱到的字上方飄出小愛心。', params: [...COMMON, { k: '愛心顏色', type: 'color', def: '#FF5FA8' }, num('愛心大小', 160, 50, 600, 10, '%')],
      templates: (p) => [sylBase(p, sungNow(p)), { mods: 'template syl notext noblank', layer: 2, text: '!retime("syl",0,900)!{\\an5\\move($center,$top,!$center+rand(-30,30)!,!$top-130!)\\p1\\fscx' + p.愛心大小 + '\\fscy' + p.愛心大小 + '\\1c' + C(p.愛心顏色) + '\\bord1\\3c&HFFFFFF&\\shad0\\fad(100,450)}m 0 -4 b 0 -10 10 -10 10 -3 b 10 3 0 8 0 12 b 0 8 -10 3 -10 -3 b -10 -10 0 -10 0 -4' }] },
    { id: 'stars', name: '星星閃閃', cat: '裝飾', desc: '唱到的字旁邊閃出一顆星星。', params: [...COMMON, { k: '星星顏色', type: 'color', def: '#FFE36E' }],
      templates: (p) => [sylBase(p, sungNow(p)), { mods: 'template syl notext noblank', layer: 2, text: '!retime("syl",0,500)!{\\an5\\pos(!$right+4!,!$top+6!)\\p1\\1c' + C(p.星星顏色) + '\\bord0\\shad0\\blur1\\fscx0\\fscy0\\t(0,180,\\fscx160\\fscy160\\frz45)\\t(180,500,\\fscx0\\fscy0\\frz90)}m 0 -10 l 3 -3 l 10 0 l 3 3 l 0 10 l -3 3 l -10 0 l -3 -3' }] },
    { id: 'notes', name: '音符落下', cat: '裝飾', desc: '每個字唱之前，上方有音符掉下來打到字。', params: [...COMMON, { k: '音符顏色', type: 'color', def: '#FFD24A' }, { k: '符號', type: 'select', def: '♪', options: ['♪', '♫', '★', '♥', '✿'] }],
      templates: (p) => [sylBase(p, sungNow(p)), { mods: 'template syl notext noblank', layer: 2, text: '!retime("presyl",-450,80)!{\\an5\\move($center,!$top-140!,$center,!$top-6!,0,450)\\fscx70\\fscy70\\1c' + C(p.音符顏色) + '\\fad(120,80)}' + p.符號 }] },
    { id: 'snow', name: '雪花', cat: '裝飾', desc: '唱到的字周圍飄下雪花，雪花一邊旋轉一邊落下。', params: [...COMMON, { k: '雪花顏色', type: 'color', def: '#FFFFFF' }, num('雪花數', 2, 1, 6, 1, '片', '每個字飄幾片'), num('飄落時間', 1400, 300, 4000, 50, '毫秒')],
      templates: (p) => [sylBase(p, '\\t(' + S(p) + ',' + E(p) + ',\\1c' + C(p.唱過顏色) + ')'), { mods: 'template syl notext noblank loop ' + p.雪花數, layer: 2,
        text: '!retime("syl",-200,' + p.飄落時間 + ')!{\\an5\\move(!$center+rand(-40,40)!,!$top-70-rand(0,40)!,!$center+rand(-60,60)!,!$bottom+50!)\\p1\\bord0\\shad0\\blur0.6\\1c' + C(p.雪花顏色) + '\\fscx!rand(70,140)!\\fscy!rand(70,140)!\\fad(150,400)\\t(\\frz!rand(-200,200)!)}m 0 -9 l 1 -3 l 7 -6 l 3 -1 l 9 0 l 3 1 l 7 6 l 1 3 l 0 9 l -1 3 l -7 6 l -3 1 l -9 0 l -3 -1 l -7 -6 l -1 -3' }] },
    { id: 'rain', name: '下雨', cat: '裝飾', desc: '整句歌詞出現的時間裡，背景斜斜地下著細雨。', params: [...COMMON, { k: '雨絲顏色', type: 'color', def: '#BFD8FF' }, num('雨量', 3, 1, 8, 1, '', '每個字附近的雨絲數'), num('落下時間', 700, 200, 3000, 50, '毫秒')],
      templates: (p) => [sylBase(p, sungNow(p)), { mods: 'template syl notext noblank loop ' + p.雨量, layer: 0,
        text: '!retime("line",' + -p.提前顯示 + ',' + p.延後消失 + ')!{\\an7\\p1\\bord0\\shad0\\1c' + C(p.雨絲顏色) + '\\1a&H60&!(function(){ var t0 = rand(0, Math.max(1, $ldur + ' + (p.提前顯示 + p.延後消失) + ' - ' + p.落下時間 + ')); var x = $center + rand(-60, 60); return "\\\\move(" + Math.round(x) + "," + ($top - 160) + "," + Math.round(x - 50) + "," + ($bottom + 40) + "," + Math.round(t0) + "," + Math.round(t0 + ' + p.落下時間 + ') + ")\\\\fad(0,0)\\\\alpha&HFF&\\\\t(" + Math.round(t0) + "," + Math.round(t0 + 1) + ",\\\\alpha&H20&)\\\\t(" + Math.round(t0 + ' + p.落下時間 + ' - 1) + "," + Math.round(t0 + ' + p.落下時間 + ') + ",\\\\alpha&HFF&)"; })()!}m 0 0 l 3 0 l -8 52 l -11 52' }] },
  ];
  FX.BY = {};
  for (const e of FX.LIST) { FX.BY[e.name] = e; FX.BY[e.id] = e; }
  FX.ALIAS = { 填色: 'kf', 經典: 'kf', KTV: 'kf', 掃光: 'wipe', 跳: 'bounce', 跳動: 'bounce', 放大: 'pop', 發光暈: 'glow', 霓虹: 'neon', 閃爍: 'neon', 轉: 'spin', 翻轉: 'flip', 搖: 'shake', 抖動: 'shake', 浮現: 'rise', 飛入: 'flyin', 散開: 'scatter', 愛心: 'hearts', 星星: 'stars', 音符: 'notes', 打字: 'typewriter', 對焦: 'focus', 模糊: 'focus', 漸層: 'gradient', 變色: 'gradient', 七彩: 'rainbow' };

  // 自訂特效（資料庫 ly_effect，登入後由畫面放進來）：{ name, base, params, template }
  FX.custom = [];
  FX.find = function (name) {
    const n = String(name || '').trim();
    const c = FX.custom.find((x) => x.name === n);
    if (c) return { custom: c, def: FX.BY[c.base] };
    const d = FX.BY[n] || FX.BY[FX.ALIAS[n]];
    return d ? { def: d } : null;
  };
  FX.params = function (def, given) {
    const p = {};
    for (const x of def.params) {
      const v = given ? (given[x.k] !== undefined ? given[x.k] : given[x.id || x.k]) : undefined;
      if (x.type === 'color') p[x.k] = FX.color(v, x.def);
      else if (x.type === 'num') { let n = v === undefined || v === '' ? x.def : Number(v); if (!isFinite(n)) n = x.def; p[x.k] = Math.max(x.min, Math.min(x.max, n)); }
      else if (x.type === 'select') p[x.k] = x.options.includes(v) ? v : x.def;
      else if (x.type === 'bool') p[x.k] = v === undefined ? x.def : v === true || v === '是' || v === 'true' || v === 1;
      else p[x.k] = v === undefined ? x.def : v;
    }
    return p;
  };
  FX.describe = () => FX.LIST.map((e) => ({ 名稱: e.name, 代號: e.id, 分類: e.cat, 說明: e.desc, 參數: e.params.map((x) => ({ 名稱: x.k, 類型: { color: '顏色', num: '數字', select: '選項', bool: '是否' }[x.type], 預設: x.def, 範圍: x.type === 'num' ? [x.min, x.max] : x.options, 說明: x.desc || '', 單位: x.unit || '' })) }))
    .concat(FX.custom.map((c) => ({ 名稱: c.name, 分類: '我的特效', 說明: '根據「' + ((FX.BY[c.base] || {}).name || c.base) + '」另存的自訂特效', 參數: c.params })));

  // 字幕裡最常用、而且有字幕行的樣式
  FX.mainStyle = function (doc) {
    const cnt = {};
    for (const e of doc.events) if ((!e.comment || e.effect === 'karaoke') && e.effect !== 'fx' && A.strip(e.text).trim()) cnt[e.style] = (cnt[e.style] || 0) + 1;
    return Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0] || (doc.styles[0] || {}).Name || 'Default';
  };
  FX.karaLines = (doc, style) => doc.events.filter((e) => (!e.comment || e.effect === 'karaoke') && (!e.effect || e.effect === 'karaoke') && (!style || e.style === style));

  // ------------------------------------------------------------ 套用
  const isTpl = (e) => e.comment && /^(template|code)\b/.test(e.effect);
  const ours = (e) => String(e.actor || '').startsWith('特效:');
  // 執行字幕裡所有模板：Aegisub／網路範本（Lua）用原版 kara-templater（fengari），內建特效函數用 JavaScript 引擎
  FX.render = async function (doc0) {
    const d = T.clear(doc0);
    const tpls = d.events.filter(isTpl);
    if (!tpls.length) return { doc: d, generated: 0, lines: 0, log: [] };
    for (const st of new Set(tpls.filter((e) => !/\ball\b/.test(e.effect)).map((e) => e.style)))
      for (const e of FX.karaLines(d, st)) if (A.strip(e.text).trim()) K.autoSplit(e, 'char');
    if (tpls.some((e) => /\ball\b/.test(e.effect))) for (const e of FX.karaLines(d)) if (A.strip(e.text).trim()) K.autoSplit(e, 'char');
    let res = { doc: d, generated: 0, lines: 0, log: [] };
    const luaT = tpls.filter((e) => !ours(e));
    if (luaT.length) {
      if (!SC.LuaFX) throw new Error('這份字幕有 Aegisub 模板，但缺少 Lua 模板引擎');
      await SC.LuaFX.load();
      const keep = d.events.filter((e) => isTpl(e) && ours(e));
      const r = SC.LuaFX.apply(Object.assign({}, d, { events: d.events.filter((e) => !(isTpl(e) && ours(e))) }));
      const first = r.doc.events.findIndex((e) => !isTpl(e));
      r.doc.events.splice(first < 0 ? r.doc.events.length : first, 0, ...keep);
      res = r;
    }
    if (tpls.some(ours)) {
      const r2 = T.apply(res.doc, { keepFx: true, filter: ours });
      r2.generated += res.generated; r2.log = res.log || [];
      r2.lines = r2.doc.events.filter((e) => e.comment && e.effect === 'karaoke').length;
      res = r2;
    }
    res.doc.fx = doc0.fx || { applied: [] };
    return res;
  };
  // 插入某個特效的模板行（同一樣式先前由特效函數或範本產生的模板行會換掉）
  function insertTemplates(doc, f, given, style, opt) {
    const owned = (e) => isTpl(e) && (ours(e) || String(e.actor || '').startsWith('範本:'));
    doc.events = doc.events.filter((e) => !(owned(e) && (opt.keepOthers === false || e.style === style || /\ball\b/.test(e.effect))));
    let ins, label, params = given;
    if (f.custom && f.custom.lines) {                     // 匯入的 Aegisub 特效範本
      label = f.custom.name;
      const main = f.custom.mainStyle;
      ins = f.custom.lines.map((t) => A.newEvent({ comment: true, layer: t.layer || 0, start: t.start || 0, end: t.end || 0, style: t.style === main || !t.style ? style : t.style, actor: '範本:' + label, effect: t.effect, text: t.text }));
      for (const st of f.custom.styles || []) if (st.Name !== main && !doc.styles.find((x) => x.Name === st.Name)) doc.styles.push(A.clone(st));
    } else if (f.custom && f.custom.template) {
      label = f.custom.name;
      ins = parseTemplateText(f.custom.template).map((t) => A.newEvent({ comment: true, layer: t.layer || 0, style, actor: '特效:' + label, effect: t.mods, text: t.text }));
    } else {
      const def = f.def;
      if (!def) throw new Error('自訂特效「' + (f.custom && f.custom.name) + '」根據的內建特效不存在了');
      params = FX.params(def, Object.assign({}, f.custom ? f.custom.params : {}, given || {}));
      label = f.custom ? f.custom.name : def.name;
      ins = def.templates(params).map((t) => A.newEvent({ comment: true, layer: t.layer || 0, start: 0, end: 0, style, actor: '特效:' + label, effect: t.mods, text: t.text }));
    }
    const first = doc.events.findIndex((e) => !isTpl(e));
    doc.events.splice(first < 0 ? doc.events.length : first, 0, ...ins);
    return { label, params };
  }
  // FX.apply(doc, '彈跳', {高度: 20}, {style}) → Promise { doc, generated, lines, style, effect }
  FX.apply = async function (doc0, name, given, opt) {
    opt = opt || {};
    const f = FX.find(name);
    if (!f) throw new Error('沒有這個特效：「' + name + '」。可以用的有：' + FX.LIST.map((x) => x.name).concat(FX.custom.map((c) => c.name)).join('、'));
    const doc = A.clone(doc0);
    const style = opt.style || FX.mainStyle(doc);
    if (!doc.styles.find((s) => s.Name === style)) throw new Error('沒有這個樣式：' + style);
    const split = FX.karaLines(doc, style).filter((e) => A.strip(e.text).trim() && !A.hasKaraoke(e.text)).length;
    const { label, params } = insertTemplates(doc, f, given, style, opt);
    const r = await FX.render(doc);
    r.doc.fx = { applied: ((doc0.fx || {}).applied || []).filter((x) => x.style !== style && opt.keepOthers !== false).concat([{ effect: label, params, style }]) };
    return Object.assign(r, { style, effect: label, split });
  };
  FX.reapply = (doc) => FX.render(doc);
  FX.remove = function (doc) {
    const d = T.clear(doc);
    d.events = d.events.filter((e) => !(isTpl(e) && (ours(e) || String(e.actor || '').startsWith('範本:'))));
    d.fx = { applied: [] };
    return d;
  };
  // 匯入 Aegisub 特效範本檔（.ass）：取出模板行與用到的樣式 → 存成一個「函數」
  FX.importTemplate = function (assText, name) {
    const d = A.parse(assText);
    const lines = d.events.filter(isTpl).map((e) => ({ layer: e.layer, start: e.start, end: e.end, style: e.style, actor: e.actor, effect: e.effect, text: e.text }));
    if (!lines.length) throw new Error('這個檔案裡沒有卡拉OK模板行（特效欄是 template 或 code 的註解行）');
    const cnt = {};
    for (const t of lines) cnt[t.style] = (cnt[t.style] || 0) + 1;
    const mainStyle = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0];
    const used = new Set(lines.map((t) => t.style));
    for (const t of lines) for (const m of String(t.text).matchAll(/restyle\(\s*["']([^"']+)["']/g)) used.add(m[1]);
    return { name: String(name || '').trim() || '我的範本', lines, mainStyle, styles: d.styles.filter((s) => used.has(s.Name)), lua: lines.some((t) => SC.LuaFX ? SC.LuaFX.isLua(t.text) : true), count: lines.length };
  };
  // 自訂進階模板文字（每行：修飾語｜模板內容，例如「template syl noblank｜{\pos($x,$y)}」）
  function parseTemplateText(s) {
    return String(s).split(/\r?\n/).map((ln) => ln.split(/[|｜]/)).filter((x) => x.length >= 2 && /^(template|code)/.test(x[0].trim()))
      .map((x) => ({ mods: x[0].trim(), text: x.slice(1).join('|').trim() }));
  }
  FX.toTemplateText = (def, p) => def.templates(FX.params(def, p)).map((t) => t.mods + '｜' + t.text).join('\n');

  // ------------------------------------------------------------ 函數指令：「彈跳(高度=20, 唱過顏色=紅)」
  FX.parseCommand = function (s) {
    s = String(s || '').trim().replace(/[（]/g, '(').replace(/[）]/g, ')').replace(/[，]/g, ',').replace(/[＝]/g, '=');
    const m = s.match(/^([^\s(=]+)\s*(?:\((.*)\)|\s+(.*))?\s*;?$/s);
    if (!m) throw new Error('看不懂這個指令：' + s);
    const name = m[1].replace(/^SC\.FX\./, ''), body = (m[2] !== undefined ? m[2] : m[3] || '').trim();
    const args = {}, pos = [];
    if (body) {
      for (const part of splitArgs(body)) {
        const kv = part.match(/^\s*([^=:]+?)\s*[=:]\s*(.*?)\s*$/s);
        if (kv) args[kv[1].replace(/^["']|["']$/g, '')] = unq(kv[2]);
        else if (part.trim()) pos.push(unq(part.trim()));
      }
    }
    return { name, args, pos };
  };
  function splitArgs(s) {
    const out = [];
    let cur = '', q = null, depth = 0;
    for (const ch of s) {
      if (q) { cur += ch; if (ch === q) q = null; continue; }
      if (ch === '"' || ch === "'" || ch === '「') { q = ch === '「' ? '」' : ch; cur += ch; continue; }
      if (ch === '(' || ch === '{' || ch === '[') depth++;
      if (ch === ')' || ch === '}' || ch === ']') depth--;
      if ((ch === ',' || ch === '、') && depth === 0) { out.push(cur); cur = ''; continue; }
      cur += ch;
    }
    if (cur.trim()) out.push(cur);
    return out;
  }
  function unq(v) {
    v = String(v).trim();
    if (/^(["'「]).*(["'」])$/s.test(v)) return v.slice(1, -1);
    if (/^[+-]?\d+(\.\d+)?$/.test(v)) return Number(v);
    if (v === '是' || v === 'true') return true;
    if (v === '否' || v === 'false') return false;
    return v;
  }

  // 工具函數（不是特效）：名稱 → { desc, params, run(doc, args, ctx) → doc 或 {doc, msg} }
  FX.TOOLS = {};
  FX.tool = (names, desc, params, run) => { const t = { names, desc, params, run }; for (const n of names) FX.TOOLS[n] = t; return t; };
  const sel = (doc, ctx) => (ctx && ctx.selected && ctx.selected.size ? doc.events.filter((e) => ctx.selected.has(e.id)) : doc.events);
  const realLines = (evs) => evs.filter((e) => (!e.comment || e.effect === 'karaoke') && (!e.effect || e.effect === 'karaoke'));

  FX.tool(['清除特效', '移除特效', 'remove_effects'], '刪除所有特效產生的 fx 行與特效模板，回到原本的卡拉OK字幕。', [], (doc) => ({ doc: FX.remove(doc), msg: '已清除特效' }));
  FX.tool(['重新套用', '套用模板', '套用卡拉OK模板', 'apply_templates'], '（對應 Aegisub「套用卡拉OK模板」）重新執行字幕中所有的卡拉OK模板行（字幕或時間改了以後用）。', [], async (doc) => { const r = await FX.render(doc); return { doc: r.doc, msg: '已套用模板：' + r.lines + ' 句、產生 ' + r.generated + ' 行特效' + (r.log && r.log.length ? '（訊息：' + r.log.join('；').slice(0, 200) + '）' : '') }; });
  FX.tool(['拆字', '拆音節', 'split_syllables'], '把沒有卡拉OK時間的行拆成一字一音節（平均分配時間）。', [{ k: '方式', type: 'select', def: '字', options: ['字', '詞'] }], (doc, a, ctx) => {
    let n = 0;
    for (const e of realLines(sel(doc, ctx))) if (K.autoSplit(e, a.方式 === '詞' || a.mode === 'word' ? 'word' : 'char')) n++;
    return { doc, msg: '已拆 ' + n + ' 行' };
  });
  FX.tool(['重新拆字', '平均分配'], '不管原本音節時間，全部重新平均分配。', [], (doc, a, ctx) => {
    let n = 0;
    for (const e of realLines(sel(doc, ctx))) { e.text = A.strip(e.text); if (K.autoSplit(e, 'char')) n++; }
    return { doc, msg: '已重新拆 ' + n + ' 行' };
  });
  FX.tool(['句尾對齊人聲', '對齊句尾', 'align_line_ends'], '每一句的卡拉OK動畫在人聲停下來的那一刻完成（不跟著後面的音樂繼續跑）。有 AI 分離的純人聲音軌最準；沒有的話會限制每句最後一個字的長度。', [], async (doc, a, ctx) => {
    const act = SC.Vocal ? await SC.Vocal.activity().catch(() => null) : null;
    const r = SC.Vocal.alignEndsSync(realLines(sel(doc, ctx)), act, doc);
    return { doc, msg: '句尾對齊：調整了 ' + r.changed + ' 句' + (r.vocal ? '（依人聲停頓 ' + r.byVocal + ' 句）' : '（沒有純人聲音軌，依字長限制）') };
  });
  FX.tool(['歌名片頭', 'title_card'], '歌曲前幾秒在畫面中央顯示歌名（約畫面寬）＋「作詞：姓名」（大小 180）。顯示=否 可移除；顯示作詞=否 只顯示歌名。', [{ k: '顯示', type: 'select', def: '是', options: ['是', '否'] }, { k: '顯示作詞', type: 'select', def: '是', options: ['是', '否'] }, { k: '作詞', type: 'text', def: '' }, num('秒數', 5, 2, 30, 0.5, '秒')], async (doc, a) => {
    const on = a.顯示 !== '否' && a.顯示 !== false;
    await SC.TitleCard.build(doc, { on, credit: a.顯示作詞 !== '否' && a.顯示作詞 !== false, lyricist: a.作詞 || (doc.titleCard && doc.titleCard.lyricist) || SC.TitleCard.defaultLyricist(), dur: Math.round((+a.秒數 || 5) * 1000) });
    return { doc, msg: on ? '已加上歌名片頭' : '已移除歌名片頭' };
  });
  FX.tool(['時間平移', '移動時間', 'shift_times'], '把字幕時間整體往後（正數）或往前（負數）移動。', [num('秒', 0.5, -3600, 3600, 0.01, '秒')], (doc, a, ctx) => {
    const d = Math.round((Number(a.秒 !== undefined ? a.秒 : a[0]) || 0) * 1000);
    for (const e of sel(doc, ctx)) { e.start = Math.max(0, e.start + d); e.end = Math.max(e.start, e.end + d); }
    return { doc, msg: '時間已移動 ' + (d / 1000) + ' 秒' };
  });
  FX.tool(['自動前導', 'karaoke_auto_leadin'], '（對應 Aegisub「自動卡拉OK前導」）把每一句的開始接到上一句的結尾，前面補上等待的 \\k，讓字幕不會忽然出現。', [], (doc, a, ctx) => {
    const ls = realLines(sel(doc, ctx)).sort((x, y) => x.start - y.start);
    let n = 0;
    for (let i = 1; i < ls.length; i++) {
      const gap = ls[i].start - ls[i - 1].end;
      if (gap > 0 && ls[i].style === ls[i - 1].style) { ls[i].text = '{\\k' + Math.round(gap / 10) + '}' + ls[i].text; ls[i].start = ls[i - 1].end; n++; }
    }
    return { doc, msg: '已處理 ' + n + ' 句' };
  });
  FX.tool(['清除標籤', 'strip_tags'], '（對應 Aegisub「清除標籤」）刪除字幕中所有 {…} 特效標籤。', [{ k: '保留卡拉OK', type: 'bool', def: true }], (doc, a, ctx) => {
    const keepK = a.保留卡拉OK !== false;
    for (const e of realLines(sel(doc, ctx))) e.text = keepK ? e.text.replace(/\{([^}]*)\}/g, (m, b) => { const k = b.match(/\\(kf|ko|k|K)\d+(\.\d+)?/g); return k ? '{' + k.join('') + '}' : ''; }) : A.strip(e.text);
    return { doc, msg: '已清除標籤' };
  });
  FX.tool(['清理標籤', 'clean_tags'], '（對應 Aegisub「清理標籤」）合併相鄰的 {…}、刪除空的標籤區塊與重複標籤。', [], (doc, a, ctx) => {
    for (const e of sel(doc, ctx)) {
      let t = e.text;
      for (let k = 0; k < 20; k++) {
        const n = t.replace(/\{([^}]*)\}\{([^}]*)\}/, (m, b1, b2) => (/\\[kK][fo]?\d/.test(b1) && /\\[kK][fo]?\d/.test(b2) ? '{' + b1 + '}\u0001{' + b2 + '}' : '{' + b1 + b2 + '}'));
        if (n === t) break;
        t = n;
      }
      t = t.replace(/\u0001/g, '').replace(/\{\}/g, '');
      e.text = t;
    }
    return { doc, msg: '已清理標籤' };
  });
  FX.tool(['清理換行', '清除多餘換行'], '刪除字幕裡多餘的換行（\\N）與重複空白，避免雙語排版跑位。', [], (doc, a, ctx) => {
    for (const e of realLines(sel(doc, ctx))) e.text = e.text.replace(/(\\N)+/g, ' ').replace(/[ 　]{2,}/g, ' ').trim();
    return { doc, msg: '已清理換行' };
  });
  FX.tool(['雙語字幕', 'bilingual'], '複製一份時間軸當第二語言（獨立樣式、放在主字幕上方或下方），再把翻譯貼進去。可以給「翻譯」文字（每行一句）直接填入。', [{ k: '位置', type: 'select', def: '下方', options: ['下方', '上方'] }, { k: '樣式', type: 'text', def: '次語言' }, { k: '翻譯', type: 'text', def: '' }], (doc, a) => {
    const main = FX.mainStyle(doc), ms = A.style(doc, main), name = a.樣式 || '次語言';
    let st = doc.styles.find((s) => s.Name === name);
    if (!st) {
      st = A.defaultStyle(name, { Fontsize: Math.round(ms.Fontsize * 0.62), Fontname: ms.Fontname, PrimaryColour: '&H00E8E8E8', SecondaryColour: '&H00E8E8E8', OutlineColour: ms.OutlineColour, Outline: Math.max(2, Math.round(ms.Outline * 0.7)), Shadow: 1, Bold: 0, Alignment: ms.Alignment });
      doc.styles.push(st);
    }
    if ((a.位置 || '下方') === '下方') { st.MarginV = Math.max(10, ms.MarginV - Math.round(st.Fontsize * 1.15)); ms.MarginV = Math.max(ms.MarginV, st.MarginV + Math.round(st.Fontsize * 1.3)); }
    else st.MarginV = ms.MarginV + Math.round(ms.Fontsize * 1.25);
    const tr = String(a.翻譯 || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    const src = realLines(doc.events.filter((e) => e.style === main)).sort((x, y) => x.start - y.start);
    doc.events = doc.events.filter((e) => !(e.style === name && (!e.comment || e.effect === 'karaoke') && e.effect !== 'fx'));
    src.forEach((e, i) => doc.events.push(A.newEvent({ start: e.start, end: e.end, style: name, text: tr[i] || '（請輸入第二語言：' + A.strip(e.text).slice(0, 12) + '）', layer: 0 })));
    return { doc, msg: '已建立雙語字幕（' + src.length + ' 句），樣式「' + name + '」' };
  });
  FX.tool(['KTV雙行', '雙行交錯', 'ktv_two_rows'], '像 KTV 一樣兩行交錯：單數句在左上、雙數句在右下（建立「KTV上行」「KTV下行」兩個樣式）。', [num('邊距', 120, 0, 600, 5, '像素')], (doc, a) => {
    const main = FX.mainStyle(doc), ms = A.style(doc, main), m = a.邊距 === undefined ? 120 : +a.邊距;
    const mk = (n, o) => { let s = doc.styles.find((x) => x.Name === n); if (!s) { s = Object.assign(A.clone(ms), { Name: n }); doc.styles.push(s); } Object.assign(s, o); return s; };
    mk('KTV上行', { Alignment: 1, MarginL: m, MarginV: ms.MarginV + Math.round(ms.Fontsize * 1.35) });
    mk('KTV下行', { Alignment: 3, MarginR: m, MarginV: ms.MarginV });
    const ls = realLines(doc.events.filter((e) => e.style === main || e.style === 'KTV上行' || e.style === 'KTV下行')).sort((x, y) => x.start - y.start);
    ls.forEach((e, i) => { e.style = i % 2 ? 'KTV下行' : 'KTV上行'; });
    return { doc, msg: '已改成 KTV 雙行（' + ls.length + ' 句）。特效請套用到「KTV上行」與「KTV下行」兩個樣式。', styles: ['KTV上行', 'KTV下行'] };
  });
  FX.tool(['延長顯示', 'extend'], '每一句結束時間延長（不超過下一句開始），讓字幕停留久一點。', [num('毫秒', 300, 0, 5000, 50)], (doc, a, ctx) => {
    const ls = realLines(sel(doc, ctx)).sort((x, y) => x.start - y.start);
    ls.forEach((e, i) => { const nx = ls[i + 1]; e.end = Math.min(e.end + (+a.毫秒 || 300), nx && nx.style === e.style ? Math.max(e.end, nx.start) : 1e12); });
    return { doc, msg: '已延長 ' + ls.length + ' 句' };
  });
  FX.tool(['連接相鄰', '補齊空隙', 'link_lines'], '前後兩句間隔很短時，把前一句延到下一句開始，避免字幕閃爍。', [num('間隔小於', 500, 0, 5000, 50, '毫秒')], (doc, a, ctx) => {
    const ls = realLines(sel(doc, ctx)).sort((x, y) => x.start - y.start);
    let n = 0;
    for (let i = 0; i + 1 < ls.length; i++) { const g = ls[i + 1].start - ls[i].end; if (g > 0 && g < (+a.間隔小於 || 500)) { ls[i].end = ls[i + 1].start; n++; } }
    return { doc, msg: '已連接 ' + n + ' 處' };
  });

  // 執行一行指令：特效或工具；ctx：{ selected:Set(id), style }
  FX.run = async function (doc, command, ctx) {
    const c = FX.parseCommand(command);
    const tool = FX.TOOLS[c.name];
    if (tool) {
      const args = Object.assign({}, c.args);
      c.pos.forEach((v, i) => { if (tool.params[i]) args[tool.params[i].k] = v; args[i] = v; });
      const r = await tool.run(A.clone(doc), args, ctx || {});
      return r && r.doc ? r : { doc: r, msg: '完成' };
    }
    const f = FX.find(c.name);
    if (!f) throw new Error('沒有「' + c.name + '」這個函數。特效：' + FX.LIST.map((x) => x.name).join('、') + '；工具：' + [...new Set(Object.values(FX.TOOLS).map((t) => t.names[0]))].join('、'));
    const r = await FX.apply(doc, c.name, c.args, { style: c.args.樣式 || (ctx && ctx.style) });
    return Object.assign(r, { msg: '已套用「' + r.effect + '」到樣式「' + r.style + '」：' + r.lines + ' 句、產生 ' + r.generated + ' 行特效' + (r.split ? '（自動拆字 ' + r.split + ' 句）' : '') });
  };
  FX.toolList = () => [...new Set(Object.values(FX.TOOLS))].map((t) => ({ 名稱: t.names[0], 別名: t.names.slice(1), 說明: t.desc, 參數: t.params.map((x) => ({ 名稱: x.k, 預設: x.def })) }));
})(typeof window !== 'undefined' ? window.SC : globalThis.SC);
