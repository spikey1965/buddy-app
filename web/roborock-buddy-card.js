// Roborock Buddy Card for Home Assistant - https://github.com/spikey1965/ha-roborock-buddy-card
// Guide and live demo: https://mymediabuild.uk/home-assistant-roborock-buddy-card/
// MIT licence. Made by My Media Build.
//
// A dashboard card for Roborock vacuums on Home Assistant's own Roborock integration: a picture of your robot and its dock
// that follows what it's doing, the live map, tap-to-pick rooms or drawn zones, controls, mop and dock status, brush and filter life,
// and a schedule of cleaning programmes saved as normal Home Assistant automations.
//
// Two looks, both free: clean (default, follows your theme) or cartoon (friendly face) - style: clean | cartoon, or Settings > Look
// type: custom:roborock-buddy-card   (every option is optional - see the README)
// Languages: English, Spanish and German. It follows Home Assistant's language, or set  language: es | de | en
const ROBOROCK_BUDDY_VERSION = "1.1.2";

// Roborock's own replacement intervals, in hours
const LIFE = { main_brush: ["Main brush", 300, "mdi:brush"], side_brush: ["Side brush", 200, "mdi:fan"], filter: ["Filter", 150, "mdi:air-filter"],
  sensor: ["Sensors", 30, "mdi:eye-outline"], dock_strainer: ["Dock strainer", 150, "mdi:filter-outline"] };
const STATES = {
  cleaning: ["Cleaning", "run"], returning: ["Going home", "warn"], paused: ["Paused", "warn"], docked: ["Docked", "ok"],
  idle: ["Idle", ""], error: ["Needs help", "bad"],
};
// sensor.<robot>_status says more than the vacuum state (charging, washing the mop, emptying the bin...)
const DETAIL = { charging: "Charging", charging_complete: "Fully charged", emptying_the_bin: "Emptying the bin", washing_the_mop: "Washing the mops",
  going_to_wash_the_mop: "Going to wash the mops", air_drying_stopping: "Drying the mops", returning_home: "Going home", docking: "Docking",
  mapping: "Mapping", segment_cleaning: "Cleaning", zoned_cleaning: "Cleaning", spot_cleaning: "Spot cleaning", segment_mopping: "Mopping",
  zoned_mopping: "Mopping", robot_status_mopping: "Mopping", updating: "Updating" };
// options the Roborock integration lists that only make sense in its app
const HIDE = new Set(["off", "custom", "smart_mode", "custom_water_flow"]);
const ICON = {
  quiet: "mdi:fan-speed-1", balanced: "mdi:fan-speed-2", turbo: "mdi:fan-speed-3", max: "mdi:fan-chevron-up", max_plus: "mdi:fan-plus",
  vacuum: "mdi:robot-vacuum", vac_and_mop: "mdi:water-plus-outline", mop: "mdi:water-outline",
  low: "mdi:water-minus-outline", medium: "mdi:water-outline", high: "mdi:water-plus-outline",
  standard: "mdi:map-marker-path", deep: "mdi:layers-outline", deep_plus: "mdi:layers-plus", fast: "mdi:run-fast",
};
const NICE = { vac_and_mop: "Vac + mop", max_plus: "Max+", deep_plus: "Deep+" };
const ROOM_ICONS = [[/kitchen/i, "mdi:countertop-outline"], [/living|lounge|front room/i, "mdi:sofa-outline"], [/dining/i, "mdi:table-chair"],
  [/bed/i, "mdi:bed-outline"], [/\bwc\b|toilet|loo|cloak/i, "mdi:toilet"], [/bath|shower/i, "mdi:shower"], [/corridor|hall|landing|stairs/i, "mdi:door-open"],
  [/utility|laundry/i, "mdi:washing-machine"], [/conservatory|sun ?room|garden room/i, "mdi:flower-outline"], [/office|study/i, "mdi:desk"]];
const roomIcon = n => (ROOM_ICONS.find(([re]) => re.test(n)) || [0, "mdi:floor-plan"])[1];
// name ideas for the "Name your robot" pop-up, or type your own
const ROBOT_NAMES = [
  ["Funny & puns", ["Dustbin Hoffman", "Sweepie Sheila", "Sir Cleansalot", "Sir Sucks-a-Lot", "Vac Efron", "Hairy Botter", "Meryl Sweep", "Suck Norris", "Dustin Bieber", "Cleanopatra"]],
  ["Sci-fi & pop culture", ["WALL-E", "R2-D2", "R2-Clean2", "Rosie", "Baymax", "Moptimus Prime", "GLaDOS", "Dust Vader"]],
  ["Cute & pet-inspired", ["Dusty", "Dee Dee", "Biscuit", "M-O", "K-9", "Waffles"]],
  ["Formal butlers & classy", ["Alfred", "Jeeves", "Mr. Carson", "Winston"]],
];
const toH = (v, u) => v * ({ s: 1 / 3600, min: 1 / 60, h: 1, d: 24 }[u] ?? 1);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const nice = o => NICE[o] || o.replace(/_/g, " ").replace(/^\w/, c => c.toUpperCase());

// a cartoon of the robot and its dock that changes with what it's doing
// Drawn for this card (not Roborock's artwork): a round robot with a lidar turret, and a tall dock with two water tanks on top
const ART_INK = "#1d2733";
// map room highlighting helpers
const MAP_LINK_KEY = "robot_vac_room_links";
const ZONE_KEY = "robot_vac_zone_anchor", ZONE_MAX = 5, MAP_MM = 12.5;   // Roborock takes up to 5 zones in one go; MAP_MM = millimetres per pixel of Home Assistant's Roborock map
const RULES_KEY = "robot_vac_rules", RULES_MAX = 10;   // walls + no-go zones saved to the robot from this card, per vacuum + map
// Home Assistant draws the robot on its map as a white disc. Finding it, plus the robot's own position (roborock.get_vacuum_current_position),
// lines the picture up with the robot's millimetre coordinates, so a box drawn on the map can be sent as a zone. Returns the disc's
// centre in picture pixels and the millimetres per pixel (map units are 50 mm, the picture is drawn at a whole-number scale).
const findRobot = (d, w, h) => {
  const seen = new Uint8Array(w * h), white = q => d[q * 4] === 255 && d[q * 4 + 1] === 255 && d[q * 4 + 2] === 255 && d[q * 4 + 3] === 255;
  let best = null;
  for (let p = 0; p < w * h; p++) {
    if (seen[p] || !white(p)) continue;
    let n = 0, x0 = w, x1 = 0, y0 = h, y1 = 0; const st = [p]; seen[p] = 1;
    while (st.length) {
      const q = st.pop(), x = q % w, y = (q - x) / w; n++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && !seen[q - 1] && white(q - 1)) { seen[q - 1] = 1; st.push(q - 1); }
      if (x < w - 1 && !seen[q + 1] && white(q + 1)) { seen[q + 1] = 1; st.push(q + 1); }
      if (y > 0 && !seen[q - w] && white(q - w)) { seen[q - w] = 1; st.push(q - w); }
      if (y < h - 1 && !seen[q + w] && white(q + w)) { seen[q + w] = 1; st.push(q + w); }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;   // a round, mostly filled blob: the robot (thin white lines and rings don't count)
    if (bw >= 9 && bw <= 120 && Math.abs(bw - bh) <= 3 && n > bw * bh * 0.45 && (!best || n > best.n)) best = { n, x: (x0 + x1) / 2, y: (y0 + y1) / 2, bw };
  }
  if (!best) return null;
  // Home Assistant's Roborock map is drawn at 12.5 mm per pixel. Newer versions draw crosshair lines through the robot, which split its
  // white middle into pieces, so the centre comes from all white pixels near the biggest piece (the whole disc).
  let X0 = w, X1 = 0, Y0 = h, Y1 = 0;
  for (let y = Math.max(0, Math.floor(best.y - 40)); y <= Math.min(h - 1, best.y + 40); y++)
    for (let x = Math.max(0, Math.floor(best.x - 40)); x <= Math.min(w - 1, best.x + 40); x++)
      if (white(y * w + x)) { if (x < X0) X0 = x; if (x > X1) X1 = x; if (y < Y0) Y0 = y; if (y > Y1) Y1 = y; }
  return { x: (X0 + X1) / 2, y: (Y0 + Y1) / 2, mm: MAP_MM };
};
const pack = c => (c[0] << 16) | (c[1] << 8) | c[2], unpack = k => [(k >> 16) & 255, (k >> 8) & 255, k & 255];
const lighter = c => c.map(v => Math.min(255, v + 60));   // HA's checker shading on some robots = the room colour + 60
const MAP_OVERLAY = new Set([[169, 247, 169], [147, 194, 238]].map(pack));   // cleaned-area checker + robot path, drawn over any room
const keepOnFade = (R, G, B) => Math.max(R, G, B) - Math.min(R, G, B) < 40 || (R > 200 && G < 90 && B < 90);   // walls, labels, robot, red no-go lines
const closeMask = (m, w, h, r) => {
  const grow = (src, val) => {   // box dilate of the pixels equal to val, returned as val/1-val
    const a = new Uint8Array(w * h), o = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) { let n = 0; for (let x = 0; x <= Math.min(r, w - 1); x++) n += src[y * w + x] === val;
      for (let x = 0; x < w; x++) { a[y * w + x] = n > 0 ? 1 : 0; if (x + r + 1 < w) n += src[y * w + x + r + 1] === val; if (x - r >= 0) n -= src[y * w + x - r] === val; } }
    for (let x = 0; x < w; x++) { let n = 0; for (let y = 0; y <= Math.min(r, h - 1); y++) n += a[y * w + x];
      for (let y = 0; y < h; y++) { o[y * w + x] = n > 0 ? val : 1 - val; if (y + r + 1 < h) n += a[(y + r + 1) * w + x]; if (y - r >= 0) n -= a[(y - r) * w + x]; } }
    return o;
  };
  return grow(grow(m, 1), 0);
};
// ---- pictures: studio renders of our own robot and docks (no maker's artwork or logo); the moving parts are drawn on top
const RBB_ART = {"clean":{"w":600,"h":354,"ppu":170,"a":{"origin":[300,242.1],"lidar":[300,33.1],"lidarX":[336.4,33.1],"lidarZ":[300,48.5],"eyeL":[208,299.2],"eyeR":[392,299.2],"mouth":[300,330.4],"cheekL":[138.4,303],"cheekR":[461.6,303],"brush":[64.6,325.8],"top":[300,34.6],"side":[590.5,167.9]},"src":"data:image/webp;base64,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"},"wash":{"w":543,"h":754,"ppu":105,"a":{"origin":[271.5,659.5],"led":[271.5,331.9],"bay":[271.5,427.2],"over":[271.5,-21.9],"bolt":[271.5,-94.2],"dustL":[-21,541.8],"dustR":[564,541.8],"tankA":[14.6,80.7],"tankB":[264.2,249.7],"dirtyA":[279,80.7],"dirtyB":[523.4,249.7]},"src":"data:image/webp;base64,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"},"empty":{"w":463,"h":636,"ppu":105,"a":{"origin":[231.5,548.5],"led":[231.5,292.2],"bay":[231.5,177.8],"over":[231.5,-11.7],"bolt":[231.5,-71.9],"dustL":[-20.6,430.8],"dustR":[483.6,430.8]},"src":"data:image/webp;base64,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"},"charger":{"w":327,"h":293,"ppu":105,"a":{"origin":[163.5,306.5],"led":[163.5,81.5],"bay":[163.5,116.2],"over":[163.5,-22.7],"bolt":[163.5,-69],"dustL":[-14.8,159.4],"dustR":[341.8,159.4]},"src":"data:image/webp;base64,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"},"washlow":{"w":543,"h":754,"ppu":105,"a":{"origin":[271.5,659.5],"led":[271.5,331.9],"bay":[271.5,427.2],"over":[271.5,-21.9],"bolt":[271.5,-94.2],"dustL":[-21,541.8],"dustR":[564,541.8],"tankA":[14.6,80.7],"tankB":[264.2,249.7],"dirtyA":[279,80.7],"dirtyB":[523.4,249.7]},"src":"data:image/webp;base64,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"},"washfull":{"w":543,"h":754,"ppu":105,"a":{"origin":[271.5,659.5],"led":[271.5,331.9],"bay":[271.5,427.2],"over":[271.5,-21.9],"bolt":[271.5,-94.2],"dustL":[-21,541.8],"dustR":[564,541.8],"tankA":[14.6,80.7],"tankB":[264.2,249.7],"dirtyA":[279,80.7],"dirtyB":[523.4,249.7]},"src":"data:image/webp;base64,UklGRig+AABXRUJQVlA4WAoAAAAwAAAAHgIA8QIASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZBTFBI9hUAAA3wQP+/MrXZtu3OZIhMh85JSkpDhJKSIiVC6qn3dHd3d3d3d3d3d5ecJy0r50n0pBI/01Kh5YQ1ZU5SbCbrCHPs/d//PSv//f8tzrUiQoIkyWHbDJxzDjjAKBEiwT28wCxwKUseeFHHcsEYvWGgf9KH3DVXdEr2oY/t6x8oBWb52x4v3JeuueeSvk98dYRK8ZXPOfl96KEXVedlfd/61HBInvlGCW/L+Tc+7MXbaFz9cRGfSS955lt/FI73tKSf29J9e3/wjW9RePlDTnzoIn4rv7br/aF4fUbMfV32a7/9vpun9Mm5q33fnYFuz5c9UNKN/zc/NOSi+1WSfugf/vW2IF/lTwv0Xuj1avTNJ7j4yvyHLudN+9vPmArAI4XVDXrO+Kud+wj7obf0/TYAz5FWV3rJpxyvitJ+6K/6iA9ksaFPWh70lynrbf6B0nLhkVF2Ns2r0rI2r9tnjRbyQ7d+DbuH2LlI3qxF21EbrfJ+6Fdu47/PyUuhbKNJXrZex7+Ohc9/JojbsKPCTIfw6fGqVaeWUtJfeyMz5wtPJSvvJ71lJzuaLcS0+F+5W9TNJQPMe0KJqysOR2A5oTzGrLbIX+QV5PoG9Q33JneQ94yJxEyJNBDvSuvnRX4jMQMVVjFOiTC/BK0+GDlqy2wENAQT40Te/yyRWZCLKzFO5EBeMS4C5DiRBbkIUVvsL9EORBbkNu7iE/6NMgvfzWg7G1sTlN4QyMj8cp2TBb7V9k8uQW6d0EuxIv93Mb/2Rja1Retl0x4mLtSm4VTZtjFxjYmBgWImsNCmTYczATzOI8htMXovG/fGTOSMYyCxBbm4UVuiIJBnZxQJCB04wPHaeCJLLHU3yWA8IbB2P48YJ7XeIl81z9vQTh5U38AjxkVCg9SCXGyIcfYHmUOtlZr2u8f880FG7uooIHvu3nhqiRVBbqsDuV+uM/ESeIULsYX9BrnNoK8gp94sMcML0cr9vstWv/i/Ee3x5ELBqUQC9/mTJ5dLvg2Oho6eyaBztOtwJILH/QS5PhMRiC3IbdwVK5FTYmaK/eXYQU8xLiKK4IJcHEn5kWJyLSeQO1PsEPMFp1gpezCvYatZzPdZezMeLDMRUSJClnS8KYh+ORyO6A93HybzsTDQRKN8eK09rxV7V6vgX1b75SjnlshN2W9SN6+Vmxscs9izSfDP34+/XCM3/Q529Qn++fvxhWdnxeY3Dr7zJLn5qh+3HbpCag6Mu27t2U6p+ZPvtJ77Sak3gx89zTWP97xJalXB++M+/Kfny8zPm5zsvOPBQn87/Sf2ivvdX2J2/7LLPZU3PqFXYn66nWFqD37mI+Vl8Etdi12ccnzu2S8SOG3+3Z+zPPaesumZp8vK3Od2dJFU6nteeNVjlspK6cs38Uxv6ed+9KzLBf3P9C+/2WVttSd8PnjtSy7NC6rS/uTnXfe6h4d7yh+4du0FrSvyAqY1xm+7fndXl4dCfccHtz/+ZdIxPD7fNv6fG4a6ulYs5WF+ctWd/7rtrkn5yDe1diW9PB94uy6Qjk/Mb4ILTWd1dWWMWXaMg0xuWtWnSjbvtk4iV60wsGQqLi7bIvHY8G/XA4vF91vkvZ2FzMmd+Sf88O6hcjx87dYfqjpuSeHM/KPxyY8+uV4Jj49v9eb11379QCywePWhujGPfKEkF+MBT9/9mf9Gwk/3jQ7DEJmdpa7W90tzOR73uNceigN6h+w7vOP+gdkK9d8n5Lkep3/m3UNRwLnXu1adv6kS+eBJ/oJQv2mfedtwDNB1ZNp31bmTYDSeIJQa9+7XzEmN/Tm29rCDMKbpmVJtB9f8nobjLi/gT+c+3lkeP4XEk8S4JITDJJ+YjIBfPTfwUs2QbnxPFIti5/bYkPOPh5n5RYJdk4f+MgI4+45JK2HMFjEgfaI76S8GYkF6JK05Erx6oxTQ9vqZGNBsOw7aqHBA2jVJdk3OvCMC6NtldTigXLrUNRFKc2HpKOBZAmYo85YHh/4UAbSPlnmhCDaiX7OMiB9tmy0w+ZJy/FBaRCuRkQ088Z7IMRRB8xaNSDhLEDhjvsIoGo8NoPWVO+tu0S9rx8thF7U40PVZybf97Ycs1SwhBKKhSKZZj6cdHtxyi4JZPM1rWCIlTZQJ+SkzD+RMNBsVF17jbNEw/zs1Xc1jnGKchplbFNJs1h88d6KAnO6+UCpVXybzvAOp0+cR6HlNJPSU1gRko/Rk42MgdyJQvDyH92M+I61hebtyCJTFgnxEQrdwpkPHIu09S8N169Ix04vThket1WaamGUbkwno9KhSgGN5YvFoM/bI0+R7Ya5ERqYYE5ETjYY3U2z3NQjPSgtnzpWfRUKqcczVKjeh9JZCk47536kWhz3RI+FDay4OFiizY9dqdVxmGoJNuNtoWcu33JJ4qq2HTNSMxWFm6Qqj5USxZVvEgy0yBi5ZTtiBmDIbVmKgCCnHhVrEvRKSqUbB+rTILVyuTcpXc3VajeOWqtqiACGrbbDqceuNuqurzM6ZsnLKcdH1lkD3uOQ1XN0O9+tBg4hkK3EQwu1YUkR6NtyztIi8eg7hHkiVcL0icw9kudnBw+i5G3fIyd5wK9JzcSHmx02I6HJcIDOb0zJzi9KPwAgzi2TDcvsJtpq1bKaWpBcal7GkiBRdHXFFSIdbjhO2OjJSgdx7Yz13SxuugWwPQzWPxS3H6bujBf4cUQQgoiI50Wi5IXGF2GYgIJlqzJmZBi3LLezV+gsJcPPhTgVGhRonbaqH25QLajbseosiTxKwvwKxTVh9aj6/bBJQjpN7oFPSV+hknc8Il7PhF/PVbdh+oiIXKKupoqI6LdbyLWMlO9b3YvYGS6ZYy07a50NSk61IjmV18TvqSwXy72z5E8VarrbcfPiNcGJ+RKRDLasrDd81iYmBFsno8GOplnDZzUn+zbO8F6czgXxYMsVa1lssCS5U6C1pwzdPS5JIx5SK/NXpZZwV9R1JdJMeKE5MFIRYDH91FGTZRR0oQDdRHedqtHwzRcz1BCBdtOwEyxSXC5I/tOJGzJf5gS9xPsPy4sNPXGSKRdz28Q+kZSxbl5gZ6P0Prb00f//OXjsbn77ldAGxiK7pkIjZJhaueOUPP2/j7VcJ2y397GMcSGI3++k//TTNU9qlFRyDHSTYImzA119SrmXJ+2T9uDObdwYz95c2asu2Wu4j7QP9UT/h75Y20l6f3qFaOsUkvbp28jup2127tDTM1NIkLWeOTwdyztayCrdo9X/YHblu7rEiKKw/kNJb2KcruIgv714vUKa4W1zOOKuW28Tl3OvZb+qp1Swuz3+avCa1eTlQra1mnm2rnjPEi1cMp6p53XUinyAQ+9e+IG6Xqqn1GU1NpJKpuQHdVDMWM+dnFc2F1cH5afLysj5jFB34xYEvVXmdRe81yi4vO/Nt00xOzdOvITlpoe7y4Pu8dopxksn/FV4uf+Ab+NxnGJWX+zV/m4v7XGx0Xt5y3V95aPmMUTrZn730KAvJP7WX/LtfwcFDckbv5eGVXzHc2t5pNF8++apZ/99G9bT1/sp/32x0X97/el96c8qno+ibFHy80X554nc9o5+sfp7yfb/gS4z6Wd6x3YsrVQtbJudPXvQBgMv6vdgKAM4f9MoCGguKT/g0++QDNykZb8VtyGdKCdhwL9I0Pmtvu8+KBYHxiMxBgGJhmEy3MSAIREFP+urbQ2ZLAggC6ZEwMOQsYRMIWD01SuQcY2AQSG+BgevTExmC3IUJ0Oi4ZB0MaCuP4SBNTH032k9tAUIgFSAE0rRaILD1Ogq5E9U4CByZItBp1A7pDtVxI60FG4F9Woea1tlJ4AIocMmAm+xGKNBz2B3YbgwUAtsOYuEUAeX1eZ87Egxc1k8zUJDznZEnDBYEl6GKgxYDBpasPOKgZlQw6LVuMQ4ODa6e6OAicDitBg4UC8OUSDAki/FwyMS1Cd5l12ohYewHCxIA0dGu1QKC5uyIhe4EbDRsmAcZisuFCZAItGu1kAi0pI1bIMHK2dEUvQYSZLuHbGIcKBrSj7cEUAxlO2QCjcBcJyhoK5Vq6DEGFIEd+2ynCJCh127EAvbjAwM1bEUDNg1/e01kDyxov3Ny/o8ZA4vAVTcbY/IGF6VxwhhTQAXzsWV4MH+MwACjoVIDOMp4k1moUaZq4oDhVmoBh5lpwAWz89x9Gi4o1XTKgqN6Mg8MqaU2BBx/qpoBRrdaBxghtX8nBwzNtrYBFnILMqgZEyDUBsLiDybgQq6tSQLWcmwZKiinHVx0S+kt8BgIFlo+OpyJtAMLk3Zgobcs9HBSsksBFg46TCml6TfAQo5LDVeExUGC1NCZBRd6S+qASdrBxUGCVIFHCCzUWudAePhj6RBwyHHTi2FRnXZgATycNPAIgYWYj4+DBOkfUERaMsZ5VIj6FgOKYyY2AwrQ0bFqc0Axls2Ag3IBFmAiF2i5WZGqsbA+bQ4otPw0lSwWsGx1LOuzCIpcj82AQq21hYDDjDehIgQd5wdsYj4oQEe3CXg4lvXZCIpUICoGsqhwFuElD4qBbN3gMRA4xPzh1ZjgTsvTrZCFROSw5ek2uhIJWBKAtikcbUMEwzYGz0cE/7Dxq4cggj/ZuG5DAQdYRJaBBEvgv7bigQH7JD77QjzwJTu/7YZD59FtDu3lR49HA193TePDL8uBIfpLLsZ++xQs8K30RFCRDhxx0wuGli07naBBzt+418WSZjDQOlly0A0HNa5zn4NNCMC1Dve4Vikc6NsFBkN4gR5yrVI8OEMV+w4ZAYli5xt00+2unoAIdLUAogENxq3eD9qlfHA4uXWAYHWpbKHHAIJs22ELLQYRpf2IhYKBxK+KTXxBArZbVdlqwFHK6PipZBFB1UapiAimrCs0gwhmbEw0QmIfjA5TwYSx7oPRYWbR0e2YXW+BRDfru/USSBjr8y0HiW52g4lu9gZI/LZ3hMRYdhcS2AMRkSh2VANCbnG8XC8DRE+oVE/mF150Q0S14zlmHAUQuKrBobeUC4A4R+AKAYQchw6q6GDCBSCq4ZEpdtzCGgGht8BDzEeHU3EZQFSjQ8wvuRxAVCMi1+NYiQ5lvwEcIdOLAaG3gCUVCIhurmp4dEPEQQJHQUS1qwEQY7nkWji0OB9xjXAQa52PuAwCcLxCO1+vi3BwnFugLCBwCS5wSPUAwrgEFhfHlukf5zo0TjkODsb5jMvDAXc1HPQWdzUcjHOVNsAhBB4GHnKc24GDmA8PvcXNggcx37kHxoMc51yH7m5wMO5u8BDz4aDWehv9r1J0mDG33gKHbk5tP4+Hbs4Ch1yPuxoOYr67GxyqnTexTBYN1e6HXA4OLe5kDxxa3A1wwN0RDJlAwhY5Cw8DB9xqPhzOEbhzgWhQ48Cht5QoDhjkOHh0o1SDw4w3YYEJdDhVNKQCCS9IhlDAoLegwRB2wCzVYNDnirqH8AyjGDCcM6EYMKi1lG5gOEhAmMgyMBhKphgM1ZRUIBgcQm4wBwaHotaCAcJTrkH3EOQVQuo4A4ZUIBpCCDtgykBoOGdC+QUGQ8kFgqGFouaD4RwBZSgw+BQ9DgznCChqPhgygZShsJAJJA0EhWp0OBPwMLRqMGj5TKliKDznGqGg1tKqoeDQAIfeMr14wYJaS7pFGXScM6FliuERAoWBaLkeeIj58Oi2kMKhhSygcEpYEPNJh0rgEYIFMZ+0/6WFQAF4dKPpLViopv1AQY1j66j3fRA2GiaoIEGNI1YDYSxqNRAcLBhS2g8L1aS8DtUBghpH49iyhRR6C+0kATjE/FIRCdXE8n8j3ZBgiLtfyFSPN8GjGzwOEgAB4q2sAISXI6qYv3DCQYccV4XHQQLIDDS2XOcQtzfoMLPUEHDoLTMN6LiVZbI4OEhAfc3OwKCF/JrdCIRjJlQ9DgjHTHDQkfhulNzMqKliGFTTHRjILXQHBlo+3cBAjwNIN2Y1HwartQADLZ9+jgAcesvYchwYcioQHtUw0Fvo3WAgrNDVWhhATwXCAPJOuQgDtRYHegv56UXP9cDAoQ8EAzmObhZKODiAnNShMpmHRyoQHAcJJhpRwN10A4Nu9OoFEt1m6fPJqRvy08vQTxLA4Dc92QOCsTwm1IABjiXQA0HQEx94dANBtU8ICKq9DAoKPReIgnMEHgUcctzwagxwC53bV+oaj9VH5/A6XePx7KLz+/tjgG0eesvRXgRwg8+U/nINAviDD599IQL4ig8Hxy7SP9v9JvWOt+mfD8zj0bnhavWP4ivlP/WTReWfMXmF77xu+/brdM9b/Sf2/g0P1Dw/P8gwtYe+5jK90/9ZjrlVHvCWy9Q+wgeYtkUPeM4Tdc5XfzQ/P5b/PtV8sFXfjL2Cc47ffe87H5bVNbPf/yjvNEvP2vvO+y3XIUzbmK9/nn+qR9/09yse09um4e7D/b/aFmgt//RHQ2O9xZaO1+iVj984OjYUduLlPaWR5Y9U7JGSW+pi8h2K7bXydnCw7nBd0KJY2o8gzHRqhfq44RysB3KaVeUK1cl6aNGsEpdtHqkDTiQFVevWR6RqBZd6QLmmHqpVS9vRehhLtaw/UB+OauXa+pBbdCu41EOLagWXM26vD7kFGdme7gTldgw/ceWy9ubw1ehwetRLPcgtyhVcgsstxQTdCi6mHL5FuYJL80h4uUW9DeHlFvUKLuHlFvUKLvVQrdyjBKHlFgU74eUW9QouoeUW9VKslPXbEnpTOxJablGw4BJablFwYGi5RcGCS+hqBQsuYeUWFTuh5RYFCy6h5RYNCy5hW1QsuISVW1QsuISVW1QcGFZuUbHgErZaxYJLWLlFxUOFlFuUXB1WbtGx4BJyLGwILisTsCG4dCYoOTCc3KJkVg+HrFay4KJjJ6RqcjCc3KJmJ6TcomPBxZSCtWi5NI+GutslqFlwCRep5kAtm3Ci/O16rg71dNoXiF5FV4fT8tUsuISTW7QsuGTHgrDG6Lk0jYc6ZaLohlByi6IFl1Byi6IFl1Byi6IFlzByi6qrNS23hFlhR8PILYqm0DAW5LemS/NoAFoSVO2GkVtULbiEkFuUbULILaqm/UgYuUXVgkuIbsp2wsgtuhZcAvzWdTnjTv5IZbPmFv5X8ARlCy4h5BZlB4ZwlC24hJBblC248HdTtxNCbtG24ML/W92CC39PbAgu6xOwIbisTFB3IH81NgSXngR1Cy7cIeBwlhQStC245EeYf+u7NI1zo3DBhVtuUbjgwi23KDyQW25RuODCLbcoXHDhDVG5wy23aFxw4XwAGo2X5lFGWvQI7z5mmFduwUbg2gRs6HGtCSrvyCm3KB1euUXlci2n3KJy8oURTrlF6YILp9yidMGFU25RuuDCKbcoXXDhlFuUPhSf3KJ2OOUWpQsunHKL1gUXthatl2KJiYzayc0yoVGfbTMzxUQ2QesNk3qHazNTZWIZOkIaDDjKRKPWYTtnMvD7Z7ap/H8f5Zvhu77RdFnvikJezW/W5Ympo0N7buacaGVX/9Bd5cmyWfBQDFZQOCA8JgAA8CgBnQEqHwLyAj4xGItDoiGhEUi1MCADBLS3fASO0Lj+eXY2eg9citz7Q0Lh0zMDOlz5gRutXH+uH+UR8gPiPID6A89fqH/w/qGdBb+zej/9uv2O93f02/33zt/WK9Yj+3/8v2DP2O9aj1nf3G9LPVZeun0d+av/A5jZBe/l+s//A8W/mtqKeIuIFtv3//+P4pesH4j82L1F8RP7x/0fYF/kP+J/8398/FX5eNHH13wE/RS/aUd930EbxUMj0tfXHMd2oFS6+dD+Hv2HXQBENVLsCEvj4KJSBO7imgORS6WH1B4NVogorSmBTYV+Z696iDr+xSIsCXvyPy8FZX9ZbXmmv+bacXTM3KYrSGr7qUW/vG2QJaOncWBZrCgFllBCAkpHBHOQLSmj3q4ukAT3tFGI/LR4dC3PjS19brEpyxi1x/tEeRc9FA7Q26Ud0pKehbRyB5cptn7liKj6g86a0gDxp2w69Q0ruyI1JGODElGxMG/aAlDkvYIRk+sxNvgfdY/W8FmjqhYJ+EDl2siypIxwHDF0MEvqWypTWBmq0g+7hFMP5n48zep0IZPfCg8kxG+7Vqfme/4CrPDc+Uu+EFN822TdLm0Z/+kubfcctfcEa0cf/xXrTzJ0GTlD/teYzfJMRvuyxpkW/yDfMsFfL18wdk73q48hVBEkV/txv5O9JLX6GkIFlrhUlZec+uVLpapyQkyhlz1+jwwwwggWbuhJ9hpBY9sTG8wbYcRMm4gjummUlEXl3frRgBeflg+XORoIwAO5OaRXdEgbe/jFc7/V31RP9n40psOfjkhf9a9e3gVahQ2jqekRBLTHw6Nbg9UCQsRgElM7f+ffhgU9V3fCva4ky1Md21XRhcNmfl2XXWpd2uUgMEknKf/rESnKNERydyaMZfoiaEj1gb1PY0r+0xfnqY4N6x3YZwd6pZ5dFW+qIwKJXrWyg8qT4gPCtscoZ039gZmKA/0pol7alCwUYFIscnRHdBSD0j+p+MgvisJIo4Z83+Ts4XfEZ8/57giiypIxnmQAIJGUhtLnIezGoXFcrErCyDA6RIzvjz6PdUl3Sc6+Q50LSK7+pSU+XnQmZ8RsR9+mgE7UMaBalcv9/FRPhV1sSs310h40Y0C1LGPALzovLw+kllBKaoY0E/c7oVG/n0QLf2DvZWmlv0e/0WMM35HC0Iv6WTfN5DVO/UZKouB6+uNq8vzvbXpEQgbyTL10S4oEVnOX6LGgWoO7qhtLyY1Kqx6ThzQLUsY9U57sHUlT6hNpwcmwb/oDX5cJnmiN/642ry/NtQ5Sg3MlQ53DqWMe/R6taJx6uaTu4M4quGLXR2k3l16O5w5qtNsCypIxwYko2Jg37QhG9TsZpuuP+I6WDrpj6cJ+qwawO1PzGCf3w5drIsqSMb+Khp/cTdt4EiMOpChFJ9f5buGnf/jIJhLx0tbIsqSMcGJKNiV6ws6CMB5qyYW95QS5UD275FDyTEb7tWs6Nm+SYjfdmDwmrxFV6ed4pz2jIxyOH4S6jtwnFyL+aTAj74b9VkWVJCCCyABXyXABdzFGvx2HVZFlSQggshRsTBv3qnOuQQYRXy5AAcGRZ7BcvUF4D8/FM0lN0pKfLylrtv4a3Kv14w+PvVY1nysaWvrnwr1cqBQhq5UdUZalMEG+AI4r/ACMp0XYtARQkbx8aWvrnwBGUtQXpg506QSesQvL9FjQLUsY9+j3+ixoFXK6QuxQIU4yARgLe/R7/RX6CY7EVsqzi0Lv6d3YinUsY9+qks1mCJeulqWMe+/z2Jd11GWGSqAMvosaBalizUZl8RsfWmwBc6s8n6KdC3PjS19c+AIynRrjoBFOhbBqANybUwN60mhUAV/s6bPHqtYsabWLTwhC5rT41J0UpCNX1JGNX1JGNX1JGNX1JGNQ1+t3T1jDCZQoWV2Qu4SLroPtGBWCp/lsEsmoA1/L2qxKv4UFmZwRoGqLvSEcGJKNiYN++HLtZFlSRjgxJRsTBv2jzQ9Dhq8fGw28YZgHvTpltMT+5ZeLrODnaKM3SDcoomhB/SiO0OugEU6Fwl9ASI+c77D5HS+r/ALR+rRgybQFmHZsf0yk3lPVEHDaljHv0e/0WNAtQyd6+ef7xCKC2iYxJs/jt4N7a0ZkEbRjQLUsY9+j3+ixhfW2skruQyQ+TNMXQJy6p9mj10VaLMIpzW19c+AIynRrjnRHbS29iTwctG8sbdQZh026z4eH6Eft0nUAQU6NcdADFcBIIp0ZPwy+XtHaCI4+JoVboU+O0Po1jHNUdeGFf6CxoFp+Ut2lWcY6b8PXQ/xMIXu5iqPo1N581q1IGNZmD46NOQyjNJd4gmkOMy9OYcP1ZbO3ZGft0qPNEF9MKrm5lRIQYMkgOu07ZPjMz7wtN3icxu3QE51k38Wv1rlJ4CRhFdpbXAh1r69W0oTd747i9cw50XEM0JJboMqM3P/3Jl3FNkLRjgshRYTBv3tOFeBgjwKn+o2/rWApVjDNAiCDLuW9ZUhnkYocmIQ5M1qkJyXq0t+vPiN0af9mJ1AFWhV1p/VKBdT8zP5kIVBLy6Nm16q0wauTfwUA8c9ST9AHXjprSe2RV1TC/3HBb2Ny2qp9oxuthCexcEZ+v4piGRCVwe3wy5S4IrkPbHQCKdC3Pi8BNDMWWubSue2d/tdXfSxd8G2rIwSEsUsUt12C9TQLeuNq8v0WNAtSu0CjhwrHftMGE181VqUywBim8CRubzoB2EAB4HfgRK1utyTuOaNiiSHCavNbS1aNY9+j3+i0DZAuwIlXzlB7izEDD8UkORZp68DD3A4qI+ay+j3+i0JBmE5Y938BDpMsZDfip8lf3crlnnmjFyRR5tuVjjavFjIVOiFkGyDSnshQqG+XG1rA28oY0VEWDtmsjX86xW0qeRe2T5fUR8v0WNAtSxjxeMfDUkT3o+UsikZexB4nERUB9y2v5ssEpq22lO1E1BNt+pA+2iEEemgyf3eXR8VNctWRd/mrV2KHSQ1LFAKvK5qezU1CL57RRdydbe4fPsX7qu0xrCE7Znebfz3TxFh1xj3+iwTBUB9zDvGfnzitiNBoOPRT5Luacc0Q5dl4+Jek80lzyYYP9eo5MypWwPO018zJO7w9qieJ/nZxCQpjZ+EDfqsiypIQQYkosJg3wgcuoUWU5WODEgSxMG+DtZAA/vwg5fplrk6imA6TGusx35s7GbCvcqzqETXoS2nntQiH6ULtcTwBQPXH/9R8lbZ7yEoFQh5+v21pk5jKOqM/w6XmUhng/IYxPDiwZb1Ku/Y9nCLrOrpToZEAdzzmndORgpoBW0QsWspj4f/qP4LDcF0gtHkAxXa95OyZDriv6/t2tht9la3T2vRk+xlfG4qYQJca3fianP88FfjhCNrh5MKy4+DDyf5Vkm18oKOwL3N0vI4z3nNw9gSdEy6ii8ZNbnST4qZhG3/RSH0W/BPe2syuyGadt81p0qJ7Qpyp+czEYW7FBvKlLLhI5uKmw1tbRQPu08Pwiq3mD0u4IGq/SY96WOlbgiKTgbYBgrvYfUdHGAJEF5ns3a5K7sy92IKlLJuuxARUxAeTWJ7/NuBLxQNVImPRsU8yfRrLAWiEelgIr5Oq8MQTZR9C50bNmDCgp+wdOfzX3UF/wuUlyiT1p//xUZsZNGdc6CJcf3esm9vo71vTl/9EOKdrKRgp7BnIqSLru1oh+Y/oRjVo6aMXVU0/Bxrw1GduOX0qbCj9YufcVZda+V/DRFPWv11WPg3WZZ6MsjYmhgaTPzM/bgE8+alSvNzx1C4NuSVWo2vHgD0u6cVVafW27eWmNxY0Tjz/9lOqTgL2mU2EVsbB809oVmw293dThsyL9+Ofv9y8gRpAr3Z3JrX2UxpH8mATryOcBQAGyuijCqKkGbE2A0cRMgm0cWdqAQjav3rX4t0kpBNCeqKJBoy8rs6We0j7VOANoAdeC5jI1WADIDOHczUbeuZtIsYxLFDzAIa/kZrWVQcdQYQEPMxH0MKdFzae4xv5AvCZySioyD9rdxpWfThJXg3Wm9lboYNxWjHkuU3oX9iFcCxbqJOsoqWoqWHEg7I0jmc647/nnl/8C9Wk9Az4E6KpR7Rvs/4sDsqVf865S111ge4haruM6oSuh0f15xKIfdGJ1EJ7kH+FSb80RzEpeTkqaXVZ6H8NC+zCHgU3s4IDXordzUTBIbYLxC3tA/NIpWOjLmdSggffhB7xm+RXTNnRC8C49KC4o/0FgcV0M1L0uH7hnKbfZPK9qyL+5tozzAVMAto69J9soe4+K0BmX9gIxWnMk395XRrjHn4HOTI2JdiPA6HSH5087uPZI62Qq03/T2Jj/0E3yKfQEg5ys/glgDd0erqcouoycIx0768lGeLtXEfmillj3UYMeJYeFbRCCIbYC8UKl//by+Gi3uTzLq3Uv0qFQ9R9wzGCMHvH3jjTRyVbj1vLXdarbfQ2EzNaJ8xcj4Vsiuhta1m/ez0pDMCPfw54JsQfJQF8F2PuTEwe5BJZek4+zyKnAqFvBJXbHzm+e64WyflK5BrPhW8ULKLGUWtppB8nJuj/U7iiDSI+OYRsVIVms/7jumfng9bti9wgYcB6BBTPI/XtDB83xAx8MrBz1az+BG3mNvzucd32OMo6ImUkURwHwajyotBfCFhxF8UiztEjn5o9NNlDM1expmblb2vxk9FldVOXZOzGCDdBdldPEFPc6UGIAAOd5BLtcZZFm42mfhJ5KXdFzzl4iyfAlIho6bdBQjnHYidN8yU3nM5gj+Av2axtkqZoCDdjCZFGTP9059stlC1w1BVDvinTuaMqf0gA3bdqOM0NMt5chQ+GQkDJ8fOoIPEfLvGZpEnZR0EXS2YB8nP7MJyMNKHOrn9nkHeVmhOhmeMnJHl7OeWY52FPtUdFvHy8ZVtfqa4JV6Y6LpSZsgOgLBwozcpyt6lP9Kfdo0DMc+ScJSoCX5mUUA7Ki+kY5S+S1xdz8FBv8u93FC3e98NGqmUv6Ueqa7pLgrFgqi0u1vanbGknOi2o9INgFqlz+rpodry1/btmh/xSBp5ldKXm/+QVkABCPeKxiGs2rLqPe3jBMSOBEkpKWVDr8vrvn2hHuxTQIdSZNG7f4GCsUskbNQLa+Bn98UeNHWu3wekhtrN3BV7rfYs2iay2LYHhvZ36roQGmR72DszNjwZzu4Ye8HpMFAfS7HSXboCa96Oi1xmTuTBXSXHVozVNM6zYyRGNEYfdU80E/UQwNwxZ/avOfOY16c4l/MOq4Z8ulZYZu/ASnE3D9z767Z93rCjlOwlYHoXJPkzWCkU40PfEGlaXqEh2+GTSgBibo+YCpN17foREoaxLmO4Xaz/q3AMVNOqgjkgMp0uWYQbbLf6p3ZKm5QJq6SUc4leqfx9VZSYEIAtFaNeAgAkLcMJJnADjwZb78EUE96+sPJKeI+shmxsCmRHqCvDVdq33fz1oNywz1TDKf+X0J+s+0tYSMC99PjG1tAn0khKCQZv2XaiaP4Ip0Ja3gkYZZK1R24SeryHdEft8e52f4vxS4Dtb/sJ9+lDbgGIt1cUlmNuaWnbYeol2IRuyCOak0ai/aznIL+LpGBn52AmObZNRJBkrAr8UE4vHeYckG7l129RX/xP+xgqK7IRQKa12KDizWIM9gl5OwJzgJC+w9XtDIs6gv/NQj74qXJuHq1gWLjH6fTx3liT0ALGgpPHTYQHkRibvSxpvQdJ0qYWQIjNO2Iwbw+pqa/06SmvW0Sr5AnhA/866nbAl4Pw921bmxQj7A9d72eJ4DIlEtc+bKbUc/1S/1SZrYfkU21p+H+ExTfMGBGoz/BoqzSTGeumiSnWpTvmBxTLJZnkvTn1BixUb30y07YL0Up79yXYg2a3pGlk1SCZLjDtIP1wKOUW7GNNmUPam8V6AvxPOK7NHAHIg5TQI0PAcITC3o3eKQ0Jl4o7cM+DNBOT8wiBREOmffMnNrPU1M2Bx3L7mqO09XKh+1yyP82fHgrColg0sRVHw7CO4M+QtqnfxCMmqQUwBkg1U9cMVTNHfDtOMKGJ/10+6MFFYNKaygya0K0tyUat5XP7x3YlS0EYBZDQku/+PCmkmg7gOLFQDHWJE7eRflSyV/pwh1DyoqcAE3gVt7Kfvgh6OVgfAo46C12w1swMX6CSfFb+FVG0pswS50SrBlvLCmGZzXYJfNHxjFkmQ/vOq9QftmE+ctJgz0vIWOZEsHb9jEGa++C5HPJKOAcV0bDcxi8LgtvkST0tooq7l+sBsYai7JPHsYW4CQENbunRVmsjb7yE18hhQR9MpGvSW/uk3McMRucXrMSW64ckG+kYCd6Pra72W82fRnRck1swXlzFrwPz0+Uuz35TurGMtaHxrPztbcxpffmip0E4GBY527bjuGN0NNN31TFq6eTxPt9f0hp1jn/jHTU2XlBXoandOiA3gXub/35/LZQhWvPjKZROavOtdHjsQp4P5HqVc6eYCJ+3yj5ixMzczQ2Lax0vbM2w0reDv3Yxy42pQtAHhi5yC+E4SwyOaR6+45my8mz/gvxCd1mrK1l54lfN0ZAPDDk4WvPZHSBzXcYN/5FTwbV/aumndsBoVrkygAwNF0LnRW9XLUvnlbzobOl+LxzpxtZ1RxFISrg3hDpyKIJVRsFJfRlQakfBV8H+8cdFmyeHX55UC626JgWEdxTwu/zJEsSO4uq0N7w+gpLsphzCtdBLjEz1wQ7AERQZ2QBNVbMLs0tqu5TO61McxquF+Lj5rV2SULFJxowjYK7KSg6xuVZ7vPQqG7ic7WJFXfv/uSH4HabNbZNv+9N/mJaXvh+ipZ08XZj9ioSdwELFiKCSiudBgfBNSVFbVulUdo54ue6uWKjbfxMbgVshDjG/4xZ0LAskZ5rzz8fY0KOKjajYMf6E3b0AfvNHGNusF+LTbSowRzJCaBUl5PFvmkm7YcJ29IU0ktRN0jSFPhpj0bMbOKeJYP37M8NbiNmlxQ9XGV2Xl645ZM0mc4yPXqNH/owBe4wKQTwyS8c/KMz0v4qaAAAeR9glvyqIBr2GTIBMxt3Wl75eTn61+c8pX3wPPnbV8HUGKbzR6m51GmqzKQ4ETWKzDtodwAAH0CHBw8/H1oheihqXD4zx/FMS6kRJ6QoCBlvzb848gAiFvKD7aLOm4T7jVePuo05EStbn/CPbjJPJ0d9yQOOMzti/hlVIGh8+aihKJKRPWT0AIvXtszBYspKAz3HL+1xpCUVrzZmHAJNEmJLDA9ty6AjyrPzP7S4n8vgj5h0v7aN83hkgHl+7wF7qELYLLCImNnfKWqcNVVHahlXXwAiqIUhz/+iLPT3qj7di0Slj08t54Oc6S7zmeksGt7tskzqJdk+FbVsO4BwnSvB03UqWE5TlFe5Jr7HnkYjYXxWQ0lzDzATcplcZIZ+sCvK7LSMsXEMgcH8dcf82A2VGsS8xrJgEjN+d0xqWMWGl/35avTMldHausLDFO6SKSnxRZb+0/F/q7n8nqIQD5YoFnP0o5L4BfoSZDX2YLITSP5ziBGEOY9+LAf9aA9YJtnKhJHDlAIq1Z2zGRlagrpZ9MTGFNe3cQ3s76P/5hVayIf1iqHdY7YwYRrLsXXlozcfqbm35cVUS/isqQpLwEL74AQQMGJk+KZtwHDjbjzmxYrKZSzaU0Rah94d8hRblTpR0Bhqg9bWmglC7SOq6OLoV4de//4qd8/O/KiG1X/VyZSbwK7lckFw13gtuKDcVi63QCJtBznUpRZZaCh9agVjprP1/GKX48ZoEwqgmTzts0iIwAFG0T9Jvs5OvBpPOHAWLOK0WOWajtXaK/G4lI01B8m8PvakJog2G7JMLwAKzo8HT6GfKpKTZMWCNjr+1H63KjZl544+yAc3owAw/k+vvkHigWeVyRjg19afsda+YdenLbpdmfmuNUu2j3rWnyl3bs43RumbMi9vKg8j0bIVUA3vVALXW/hP6PEZ4PY3zx9F2W4/zlSGXmlF5gHYb1zP3kMf9VD6aC5bUdKJhXSWGi9FGGk6B48Zns05+VH5UfsS/PyFCG+O5mLuox8Ibk4/pK20TS+yrcIC2Sf8fx0/Lfa5aQuJGN7nYacp6auvVBxCGr/maBWfRY28Z3YCf1dYgxyzkB0hmylcSLZBV8cHIHoinSxAmZT/KTJxA/nfXZhpiiYxjjehRZ29ZeHQ8zzYMZVXxKIDnS/t37//P1pRV44fjWPcHcEMSZAiLpAoCnhBEM7ZFPeeUY+qkIcvy16yQ6mfoD66BgONYaS/3/f7ICzGqRzBbN4E/OTwjX6fGd6U4YWKxuj36dLP4/9/FqInHA5pYJXD09zoyrw4Knwuhz6zobMX2O+E2KctDhJzm4KUTqtz5HuQP/Xx2KfPRlUTiUq5TjBUDgOj89SZTCavOm0lRyrSdkXhPtYuYPpeaJu8oNZ8EYUWLLKuwhHfoOFT6PrtpQY9/JkO13h0N4Bt3wEWqIyowGd3QNSLwi0qfXDTWUuRZ1BR8vqPyhDy6oacyJcBbtA0EOUJXykkNHLP4Hi8bb07m7GAnAyiL6CNrcwaEV1jYAeAYshSfyUw6VaVDuKMvovUcObFozdwP8amDwsATKUfcBLEENK00ABfXDVNrKcbI01k7kfeX67RnJRuJ5s52KzjsbnzrKxQyRSrXdLYwrij6IqBJYiQqjQWAPkZLExtIcrYVrW5LRQeQwejWXfM8DbtTsyUrpo/tvXSF3QWdiCH2kZ15jWfaREyPfjCARvpkAN1iJQLbr8fWLrdeVr15WvXla9eQQgJGgAWVGq2FPOGoyXhRLfPTDE+Hii3quvnI0MeWhg8bTZS/ZCzoxAlSrGZtzpSs2+6xThLjuDQawKNlYvrJVBxp6tZKPyX3364cy0FhAnA3cuAAAFwVSk/V7bYYT/7m7stUw2HYSPZI6SV7dJkfMFT5YnUB/fGY+hm9W+yrUZ+PvjSmMjgI9ZW9OVSnocN/xdFwWYxrM5WXGAKt99yd2jWU0KybObORhbPy/MPTyepz7SpPDboAyRnIZh6BEhxvxMgtth2Bg0D7dAuloMm6EDTQ/0djoZTNJv0djn5jFyyFac59C98JRJ1pE0HglpKNMqQ4v7m/sgEDAId0jBrSt8zutwAAAAKatP40PkykpFj8QSi08xLoEFJTW3uq7pHjw7YOEh9nYVXnUOsgAAAAAkdiX4tIMRnGqNBUdZX1WtNQwMAG1j+3uiaX/pkj/yK1ePurmEwQHH/Dn4bhTGwZ6fil/TFFsvemXMLvh5LxJUQdwMYKG7BkqyPeagCTg2C78OMj7HzgHvUQAbE7VrvMGWFKbXoWSzX91Qw4hkAfArzlP8kF24jjDPraAAdeWv0qdaGf+hjFBR+HhRbYAAAALQVe6NqMC4AM/sbVW+v947eu8JsPMhokJSBi8QQ7hruONF9tjWLGMroEg16vrL4/lJ/zQnRbfiW0ne8WprVBJOZ2LPLHqADAT3b7qkB/bsMXvtmpWQQ7/OxU2ozR60lItaDhGirTwZNRMaYLo6JEB5W+Onzjp6cdPWL4gIXyUjBhMmroZ40bHrHRJm2Ai/SLowZDj5AGwjvv3iOUmbBymwvh7oQ5bjN3GjY9Y6JM2g73gIiQuidM1E449MG+8TjmqpQ7hEWvlANfbglOaG9qK3t1Rp9FekHRqEJE1FUBmvGfZOmslGxWQfpyor+/1Vu4WyCIA2dXi9vFe3mlqG0bqriWB1Vanguf+g6tKj2sxBJaEKIGKRcLawnj0+xzXVHmVfo43WF2JlAG+oUMf3yfjeF+1se+Lx/G6TIU1rA46N2tqHLaZeo7Y93vtcx//FzEhizfoE6Nn6FPWxq32w+M+JjP8EVVHHemgAf2yGtPca/f/UKrJ4wQhHwV90hZIgTM3iZuQVM7DP+as8n5UEYBa77LQIqEf0YiKhhS8KrvPIT1QQnDWzshJp6PyZyYOi/4vxk2GJj9J7iEgb6N5bzbLV4C3Il2kh2yNx02XJxcOHTTPhFuH+eBeJC8+UKDEfuFM7lGWqdh+UsD6GdtkC/3FI+6vCoUqZxnOTXPDyMt1YR2tf+CUkzEi9uuhuhQvUrF/ob3pvt6dV3RNytEeVW5RuzCasESLD+gY3oa1+GPQhqNKSydRyToiZI7i7IJtFSk5UdSU+UVakoWZA64EjwDzgGJ0nTW4OIHMyRUThxD5Rv0OsCwAAAABfGbQVph21lmrbIfykPHoKpc4eMAdYQ22aQb1FP1G97fXsowx9ppSSGPhANtXfhdV3QM0vIt/3FhNAAABkpYCVuC1fdeS7duBFSuspt3H2jfGofuLaQEv/RTJ8apq7tn1pJayNkoIhhpeg4O4LHgBFL8IGqkgsKzSsFkXLRPgAGw2hADD2k4yXCg96hx2igu+xcgQs2D9scN/fZdk4P/0uoDoBKiW+4sytOKckbKIejOlrVt9dqbbaL8Asl1WLZs2QBfPRxNSMdJ+X/ycUYEBZ0jZdbzx3HynmHwlhZfzdUhS7rygra754x1TbOTna8ry/EnyKdHtKTJE250ZaXHONij4VkDU4dbmWF9EvVH0Xrbvc7gaVuIHlCeLl3nb0edual3AG5TDRe6cQF7EfIlyeIcqWzcN5u3Y6aCVX9ycXuC/JPU+RyWFWYfORGgTofTg//5+ggF4WkWnWbHU0vF/5wu01xUjOp/1n8i/WaZAxdkUrGdvM52/YIG4IlXdYZhWyVV/Kn+ec4FCJf1vTlfiNAqm1dtnrRCwy9IH9/9ZWs8/lmF/NU6ugN0dhlLX7xf33Hsy2I7LdiP1tTEVRoBdZwqXwNNK9wqcVXvHswyab4/cqqRMtm3d8bcM6np+4juytekGNtZP0vSfxCPagGTkx8+jHuJTQWakteXxpL4/ZAzK8iVno8fkVrrnQyJJVz1cxGFOv2rAjYd3mZbWV45N3EepJ/pEuK4wf46T7gcP2e2E2nHj+nTbo+s5DWJQwtVWFVUBKo22hABC8tTiNstmKSbFc0gfl19FwOIAvYRVIMUwR24Jz7Tf1uuZV97pChMalh3Qh0OyrCc2+a4PlD+UJVrgURlebQLW149pjgceV7/+K4uiP6iynz5w/f25jtdWN7fpm9vN00EznX+6PnREObO0mNiP/hg/TOffolZps142+suz+Oa4aMwvqGgCkCcPkTdkcys7s9MXOfh5AdyNc/7KixyQahLuq+H/0tktVL+lagHp4fG930lxkCPsLp4rOe7BIQOyITrC/V+dDTZ2IAZXKAAEqWYWBk5W0rFXF0CwA+eZpyU5vaThYMyehY/fLPjngzkPKxTFSQ1lsVuqLhHdE+oKtEMnQDSAIqeymqpQUxAAIXy8J69fduswHAVUqtuTtLUzbcYqAXzZc6kL8Zn723uAK97wztrESbtmvHjx48eYZ6BiE1OtI6FKlU+OaDoylLZSmNFpMNfi7Loo03qiyqXxVGjXADuEpO43k0FsRC60qUlj2oDlsz6YNVta52kkd/NNgD3hI8cJRM6XnPGNDV5oKhqHLBmLpnWQxdi/Nym23U96Yc+AIWdcizDQ+2WNYp8JFclRGsP9MOughCl13Jhx4zgQVKLCdH91blPoTK8GCeTnjj/+gsyqTMp77KCCD1yEp4TxJ1ZX6Y7tCVo6ySXT/AmhPS0QkAAAAIbNhFVpvjyWlClB0x7ALvIwRPT3+7jhbnPjKa9jNCKsaArVUDIr60tyJO/uTGDRWGpobsFkdRRXsKC4OGk+29q16DXwpuQbxloz/Wnt1D9N/NIbTI2L/WLYo2v5OzHSxJAAAAy+Dylt22jbXKDbNeVX/gp9ekrp80l/Kcng7XVlZEnD3HiLl+ia+kDUv9Kn8bY8vaHgT3/fmffjgwV1dgdeUZHtJhhmCNNGapfIdtYfVHJ+2TJ/GeN0uawpZdAQ5nRBCd5rOtW2BW4spE9i38Ts6WIDLnFQGVjpc0WXWSfAk91sNriGDCJu7OF6xMFLMQNGgP2FH/GD9wL2bg2y1PsZx0wKsvhhhAsuqlGxRY2kniSb7l1KPMUc/kSi2Btha7XS0QnwKeWzgL8vOVBzL6E0HmFdjAJIK43iJk6HTXWuPZ2y9X1ZnbUyWra133SUTuQay0RPmaJcW3De//ycT9x3JHShQ+iwtSgu3tal1xHVXsEyRQ7NCQhBix31U4ZiBZqP8dwD7pOY2a528kBKly8XL0r7CbgvV+DhjHP/zJGrHpRBL/WkiI34uQATzdJvE9hXUMtlL3/z7t9443u5iRcMonUZxJbLGWB6tcXuJ8skjuZBEwt0DQyo/NlavEHToEKZm4daK+EX9dMFcLDWG41IwJmwtMeZoUoqVzwDfqoOmIGEZq69UIMWlV22TtZohwhZ9rgKRGwWhqaAIMyjGtD3iP2McpA3sl8GqJiWpZC/QDy1MWVwNVpwUFMiCvzDPNj1eah/+RW+Bvv4NBVWCVTy8+QxHnc0F0HXSlekxVwl/MMamrD8SZ6wlE0Pz021CW+ENm7jMusPSUvj2sWIQJl94bj3+RpAM6cFbon4lTkgiHZZ79nWxR0EOoxpxPJpRc/+b4incCsAEQwOFeH0ANyTC4czDZ94GdDDBaf1pbaT8VBuA0gTDLwhIT8bTijwRzO3V+UZhli+j1o5AJ7Zu+ksVOBTw9bNNQcyw22Bl73fjI7/L3hN1H+2CLa35V5D7L1GAaeQ6hxvXcwS4vQteB+dhkXpdfRxzYAGNdwjDdk1CN6gJUzjsY+duKMAXNY47Ay585H/Gw4omxQCFo+9FDXY/meqaPYRKlHWmgPSuYVGbihptnKvfZp5AwENtEHwf5hNHV2d86xqOPXYkisHdMj5JBRo7FlK6by0fEq6N9nKDFDgfunDSBFMb/i0FDzneZws08PBZtJij5FYsVUySKjP1zzVUt2/eQfl4F7CVHLxWmYg5EHNAXpX2wMPovE/3QG0ps7ZAZJP15ZUnPur7y0RTNs5PuI3b3YeVcGQjAFbOLOazmGpNHLbpfD9Zw3ub6xi8CVK+9GICHw/eb7wI2S3SVf/SrbvIXbLPzu84Zt7wzB1AAAAAAAAAAAAAAA="}};
const f1 = v => Math.round(v * 100) / 100;
// place a picture so its floor point sits at X,Y with k drawing units per picture unit (the same for robot and dock)
const addOnLook = look => (look && look !== "clean" && window.RoborockBuddyLooks?.[look]) || null;   // "clean" is built in
const artImg = (n, X, Y, k) => {
  const m = typeof n === "string" ? RBB_ART[n] : n, s = k / m.ppu, o = m.a.origin, x = X - o[0] * s, y = Y - o[1] * s, w = m.w * s, h = m.h * s;
  return { x, y, w, h, k, X, Y, at: p => [f1(X + (m.a[p][0] - o[0]) * s), f1(Y + (m.a[p][1] - o[1]) * s)],
    tag: `<image href="${m.src}" x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}" preserveAspectRatio="none"/>` };
};
const ART_DEFS = `<defs><radialGradient id="rbbShadow" cx="50%" cy="50%" r="50%"><stop offset=".45" stop-color="#000" stop-opacity=".42"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient></defs>`;
// the robot: side brush, floor shadow, picture, laser glow and (cartoon) face
const artRobot = (look, X, Y, k, mood) => {
  const pack = addOnLook(look), rb = artImg(pack ? pack.robot : "clean", X, Y, k), [bx, by] = rb.at("brush"), [cx, cy] = rb.at("lidar");
  const arm = a => { const c = Math.cos(a), s = Math.sin(a), L = k * 0.78; return [-0.2, 0, 0.2].map(d => `M0 0Q${f1(c * L * 0.5)} ${f1(s * L * 0.5)} ${f1(Math.cos(a + d) * L)} ${f1(Math.sin(a + d) * L)}`).join(""); };
  const brush = `<g transform="translate(${bx} ${by}) scale(1 .42)"><g class="sbrush" style="transform-origin:0px 0px"><path d="${[0, 2.09, 4.19].map(arm).join("")}" fill="none" stroke="#6f7b8a" stroke-width="${f1(k * 0.045)}" stroke-linecap="round"/></g></g>`;
  const lr = (rb.at("lidarX")[0] - cx) * 0.6, lh = (rb.at("lidarZ")[1] - cy) * 0.6;
  rb.svg = `<ellipse cx="${X}" cy="${f1(Y + k * 0.1)}" rx="${f1(k * 2.1)}" ry="${f1(k * 0.84)}" fill="url(#rbbShadow)"/>` + brush + rb.tag
    + `<ellipse class="lidar" cx="${cx}" cy="${cy}" rx="${f1(lr)}" ry="${f1(lh)}"/>` + (pack?.face ? pack.face(rb, mood) : "");
  return rb;
};
// a pulsing warning triangle, centred on x,y (s = half its width)
const artWarn = (x, y, s) => `<g transform="translate(${f1(x)} ${f1(y)}) scale(${f1(s / 14)})"><g class="fx alertb"><path d="M0 -13L14 11H-14Z" fill="var(--error-color,#e5484d)" stroke="var(--error-color,#e5484d)" stroke-width="4" stroke-linejoin="round"/><path d="M0 -6V2M0 7v.2" stroke="#fff" stroke-width="3.2" stroke-linecap="round"/></g></g>`;
// out of water, where the dock's tank isn't in the picture: a small empty water container with the warning
const artDryBadge = (x, y) => `<g class="drybadge" transform="translate(${f1(x)} ${f1(y)})"><rect x="-13" y="-14" width="22" height="27" rx="5" fill="#8fd3ff22" stroke="var(--rbb-line,#dbe9f7)" stroke-width="2"/><rect x="-8" y="-19" width="12" height="5" rx="2" fill="var(--rbb-line,#dbe9f7)"/><path d="M-10 8q4 -2.5 8 0t8 0" fill="none" stroke="#4aa8e8" stroke-width="2" stroke-linecap="round"/>${artWarn(9, 7, 9)}</g>`;
// dirty water tank full, where the tank isn't in the picture
const artFullBadge = (x, y) => `<g class="fullbadge" transform="translate(${f1(x)} ${f1(y)})"><rect x="-13" y="-14" width="22" height="27" rx="5" fill="#8fd3ff22" stroke="var(--rbb-line,#dbe9f7)" stroke-width="2"/><rect x="-8" y="-19" width="12" height="5" rx="2" fill="var(--rbb-line,#dbe9f7)"/><path d="M-11 -8q4.5 -2.5 9 0t9 0V8a3 3 0 0 1-3 3H-8a3 3 0 0 1-3-3Z" fill="#8a6a42"/>${artWarn(9, 7, 9)}</g>`;
// a tank that needs attention: pulsing red outline and the warning
const artTankAlert = (d, a, b) => { const [ax, ay] = d.at(a), [zx, zy] = d.at(b);
  return `<rect class="fx alertb" x="${ax}" y="${ay}" width="${f1(zx - ax)}" height="${f1(zy - ay)}" rx="${f1(d.k * 0.24)}" fill="#e5484d14" stroke="var(--error-color,#e5484d)" stroke-width="${f1(d.k * 0.09)}"/>` + artWarn((ax + zx) / 2, ay + (zy - ay) * 0.4, (zx - ax) * 0.2); };
// the dock, plus whatever it is doing: lights, charging bolt, warm air, water drops, emptying swirl and dust
const artDock = (X, Y, k, mode, kind, dry, full) => {
  const low = dry && kind === "wash", brim = full && kind === "wash", d = artImg(low ? "washlow" : brim ? "washfull" : kind, X, Y, k), u = k / 18, [lx, ly] = d.at("led"), [bx, by] = d.at("bay"), [ox, oy] = d.at("over"), line = `stroke="${ART_INK}" stroke-width="1.3" stroke-linejoin="round"`;
  let s = "";
  if (mode === "emptying" && kind !== "charger") {
    const puff = (p, side, delay) => { const [x, y] = d.at(p); return `<g transform="translate(${x} ${f1(y + (delay ? -14 * u : 0))}) scale(${f1(u * 0.75)})"><path class="puff ${side}" style="animation-delay:${delay}s" d="M-14 6a8 8 0 0 1 4-15a11 11 0 0 1 21-4a8 8 0 0 1 11 12a7 7 0 0 1-4 7Z"/></g>`; };
    s += `<g class="fx dust" fill="#d9cfbc" ${line}>${puff("dustL", "l", 0)}${puff("dustL", "l", 0.9)}${puff("dustR", "r", 0.45)}${puff("dustR", "r", 1.35)}</g>`;
  }
  s += d.tag;
  if (low && brim) {   // both at once: the full dirty tank is laid over the picture with the empty clean one
    const f = artImg("washfull", X, Y, k), [ax, ay] = f.at("dirtyA"), [zx, zy] = f.at("dirtyB");
    s += `<clipPath id="rbbDirty${Math.round(k * 10)}"><rect x="${ax}" y="${ay}" width="${f1(zx - ax)}" height="${f1(zy - ay)}"/></clipPath><g clip-path="url(#rbbDirty${Math.round(k * 10)})">${f.tag}</g>`;
  }
  s += `<circle cx="${lx}" cy="${ly}" r="${f1(k * 0.2)}" fill="#fff" opacity=".14"/><circle class="led" cx="${lx}" cy="${ly}" r="${f1(k * 0.09)}"/>`;
  if (low) s += artTankAlert(d, "tankA", "tankB");
  if (brim) s += artTankAlert(d, "dirtyA", "dirtyB");
  if (mode === "charging") s += `<g transform="translate(${ox} ${f1(oy - 5)}) scale(${f1(u)})"><path class="fx bolt" d="M3 -13l-9 13h6l-3 10 10-14h-6l3-9Z" fill="#ffd166" ${line}/></g>`;
  if (mode === "drying") s += `<g class="fx warm" fill="none" stroke="#ffb35c" stroke-width="2.4" stroke-linecap="round">${[-20, 0, 20].map(x => `<path d="M${f1(ox + x * u)} ${f1(oy + 2)}q-5 -6 0 -12t0 -12"/>`).join("")}</g>`;
  if (mode === "washing" && !low && !brim) s += `<g class="fx drops" fill="#6fc3ff">${[-18, 0, 18].map((x, i) => `<path d="M${f1(bx + x * u)} ${f1(by - (i === 1 ? 10 : 4))}q3.5 6 0 8.5q-3.5 -2.5 0 -8.5Z"/>`).join("")}</g>`;
  if (mode === "emptying" && kind !== "charger") s += `<g class="fx swirl" style="transform-origin:${bx}px ${by}px" fill="none" stroke="#ffd166" stroke-width="2.4" stroke-linecap="round" transform-origin="${bx} ${by}"><path d="M${f1(bx - 12 * u)} ${f1(by - 5 * u)}a${f1(13 * u)} ${f1(13 * u)} 0 0 1 ${f1(23 * u)} -2"/><path d="M${f1(bx + 12 * u)} ${f1(by + 5 * u)}a${f1(13 * u)} ${f1(13 * u)} 0 0 1 ${f1(-23 * u)} 2"/></g>`;
  d.svg = s;
  return d;
};

// mode: docked / charging / washing / drying / emptying (robot in the dock), cleaning / returning / paused / idle / error (robot out)
// look: "clean" (built in) or the name of an add-on look
const robotArt = (look, mode, kind = "wash", dry = false, full = false) => {
  const badges = (x, y) => (dry ? artDryBadge(x, y) : "") + (full ? artFullBadge(x, y + (dry ? 38 : 0)) : "");
  const pack = addOnLook(look), clean = !pack?.dizzy;
  if (kind !== "wash" && (mode === "washing" || mode === "drying")) mode = "docked";   // only a wash dock washes and dries mops
  if ((kind === "charger" || kind === "none") && mode === "emptying") mode = "docked";
  let home = ["docked", "charging", "washing", "drying", "emptying"].includes(mode);
  const sleepy = home && kind === "none";   // no dock: on the floor, asleep
  if (kind === "none") home = false;
  const solo = !home && (mode !== "returning" || kind === "none");
  const svg = (box, body) => `<svg viewBox="${box.map(f1).join(" ")}" class="pic" aria-hidden="true">${ART_DEFS}${body}</svg>`;
  if (home) {
    const dk = artDock(150, 140, 18.3, mode, kind, dry, full), rb = artRobot(look, 150, 140, 18.3, mode === "docked" ? "sleep" : "ok");
    const wide = kind === "charger" ? 132 : 170, top = dk.y - (kind === "charger" ? 24 : 28), bottom = Math.max(dk.y + dk.h, rb.y + rb.h) + 5;
    return svg([150 - wide / 2, top, wide, bottom - top], dk.svg + rb.svg + (kind !== "wash" ? badges(150 + wide / 2 - 20, top + 26) : ""));
  }
  if (!solo) {   // going home: the robot in front, its dock behind
    const dk = artDock(232, 128, 15, mode, kind, dry, full), rb = artRobot(look, 88, 140, 25, "ok");
    const top = Math.min(dk.y, rb.y) - 8, bottom = Math.max(dk.y + dk.h, rb.y + rb.h) + 8;
    return svg([0, top, 300, bottom - top], dk.svg + `<path class="fx dots" d="M${f1(rb.x + rb.w + 6)} 140H${f1(232 - 15 * 3)}" stroke="var(--rbb-line,#fff)" stroke-width="3" stroke-dasharray="1 9" stroke-linecap="round" opacity=".8"/><g class="bob">${rb.svg}</g>` + (kind !== "wash" ? badges(36, top + 26) : ""));
  }
  const rb = artRobot(look, 88, 134, 29, mode === "error" ? "bad" : sleepy ? "sleep" : "ok"), [tx, ty] = rb.at("top");
  let extra = "";
  if (mode === "error") extra = clean
    ? `<g transform="translate(${tx} ${f1(ty - 18)})"><g class="fx alertb"><path d="M0 -13L14 11H-14Z" fill="var(--error-color,#db4437)" stroke="var(--error-color,#db4437)" stroke-width="4" stroke-linejoin="round"/><path d="M0 -6V2M0 7v.2" stroke="#fff" stroke-width="3" stroke-linecap="round"/></g></g>`
    : pack.dizzy(tx, ty);
  const move = sleepy || (clean && mode === "error") ? "" : mode === "error" ? "woozy" : "bob";
  let s = mode === "cleaning" ? `<g class="fx trail" fill="none" stroke="var(--rbb-line,#fff)" stroke-width="2.5" stroke-linecap="round" opacity=".55"><path d="M4 ${f1(rb.y + rb.h - 6)}q18 -8 26 -2"/><path d="M2 ${f1(rb.y + rb.h - 20)}q12 -6 20 -2"/></g>` : "";
  s += `<g class="${move}">${rb.svg}${extra}</g>`;
  if (mode === "paused") s += `<g fill="#ffa600"><rect x="${f1(rb.x + rb.w - 18)}" y="${f1(rb.y - 14)}" width="5" height="16" rx="2"/><rect x="${f1(rb.x + rb.w - 9)}" y="${f1(rb.y - 14)}" width="5" height="16" rx="2"/></g>`;
  s += badges(157, rb.y - 8);
  return svg([-2, rb.y - 34, 180, rb.h + 42], s);
};

// the built-in Clean look follows the Home Assistant theme; an add-on look brings its own colours
const cleanCss = css => css.split("\n").map(l => /\.map \.hint/.test(l) ? l : l
  .replace(/#ffffff([0-9a-f]{2})\b/gi, (m, a) => `color-mix(in srgb, var(--fg) ${Math.round(parseInt(a, 16) / 2.55)}%, transparent)`)
  .replace(/background:var\(--fg\)/g, "background:var(--sel)").replace(/border-color:var\(--fg\)/g, "border-color:var(--sel)")
  .replace(/#0b1a2e66/g, "color-mix(in srgb, var(--on-sel) 55%, transparent)")
  .replace(/([^-])color:#0b1a2e\b/g, /#ffd84d/.test(l) ? "$&" : "$1color:var(--on-sel)")
  .replace(/background:#(0b1a2ecc|0b1a2e|14263f)\b/g, "background:var(--solid)")
  .replace(/([^-])color:#(dce9f7|fff);/g, /\.rsave/.test(l) ? "$&" : "$1color:var(--fg);")
  .replace(/(background:[^;}]*?)#000000([0-9a-f]{2})\b/g, (m, pre, a) => `${pre}color-mix(in srgb, var(--fg) ${Math.round(parseInt(a, 16) / 7)}%, transparent)`)
  .replace(/#ffd2d2/g, "var(--bad)").replace(/#9ff0b9/g, "var(--ok)").replace(/color-scheme:dark;?/g, "")).join("\n") + `
:host { --fg:var(--primary-text-color,#e6e8eb); --muted:var(--secondary-text-color,#9ba3ad); --solid:var(--card-background-color,#1c1c1e);
  --sel:var(--primary-color,#03a9f4); --on-sel:var(--text-primary-color,#fff); --acc:var(--primary-color,#03a9f4); --acc2:var(--primary-color,#03a9f4);
  --ok:var(--success-color,#43a047); --warn:var(--warning-color,#ffa600); --bad:var(--error-color,#db4437); --rbb-line:var(--secondary-text-color,#9ba3ad); }
ha-card { background:var(--vac-card-bg,var(--ha-card-background,var(--card-background-color,#1c1c1e))); border:var(--ha-card-border-width,1px) solid var(--ha-card-border-color,var(--divider-color,#8885));
  border-radius:var(--ha-card-border-radius,12px); box-shadow:var(--ha-card-box-shadow,none); -webkit-backdrop-filter:none; backdrop-filter:none; }
ha-card::before { opacity:.07; }
.hero .scene { background:none; }
.nametag { background:color-mix(in srgb, var(--fg) 8%, transparent); color:var(--fg); box-shadow:none; }
button.nametag .pen { color:var(--muted); }
.pic .led { fill:var(--tint,var(--success-color,#43a047)); }
.run .pic .bob { animation:glide 3.2s ease-in-out infinite alternate; }
@keyframes glide { from { transform:translateX(-4px); } to { transform:translateX(5px); } }
`;
const CLEAN_EXTRA = "\n" + ".maplaunch > ha-icon, .maplaunch small, .maplaunch .chev { color:var(--on-sel); } .maplaunch small { opacity:.9; } .rwarn { color:var(--fg); } .mov { background:var(--solid); }\n";
const cardCss = (look, css) => addOnLook(look)?.css(css) ?? cleanCss(css) + CLEAN_EXTRA;

// ---- the cartoon look: built in and free since 1.1.0 (pick it with  style: cartoon  or in Settings > Look)
const CARTOON_ROBOT = {"w":606,"h":354,"ppu":170,"a":{"origin":[303,242.1],"lidar":[303,33.1],"lidarX":[339.4,33.1],"lidarZ":[303,48.5],"eyeL":[211,299.2],"eyeR":[395,299.2],"mouth":[303,330.4],"cheekL":[141.4,303],"cheekR":[464.6,303],"brush":[67.6,325.8],"top":[303,34.6],"side":[593.5,167.9]},"src":"data:image/webp;base64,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"};
// the friendly face (cartoon look only): awake, asleep, or dizzy when it needs help
const artFace = (rb, mood) => {
  const k = rb.k, er = k * 0.15, [lx, ly] = rb.at("eyeL"), [rx] = rb.at("eyeR"), [mx, my] = rb.at("mouth");
  const ink = `stroke="${ART_INK}" stroke-linecap="round" stroke-linejoin="round" fill="none"`, w = f1(k * 0.055);
  const cheeks = ["cheekL", "cheekR"].map(p => { const [x, y] = rb.at(p); return `<ellipse cx="${x}" cy="${y}" rx="${f1(er * 0.95)}" ry="${f1(er * 0.55)}" fill="#ff8fab" opacity=".7"/>`; }).join("");
  if (mood === "bad") {
    const sr = er * 1.35, swirl = x => { let d = `M${x} ${ly}`; for (let t = 0.5; t <= 15.5; t += 0.5) d += `L${f1(x + Math.cos(t) * sr * t / 16)} ${f1(ly + Math.sin(t) * sr * t / 16)}`;
      return `<circle cx="${x}" cy="${ly}" r="${f1(sr * 1.12)}" fill="#fff" ${`stroke="${ART_INK}"`} stroke-width="${f1(w * 0.6)}"/><path class="swirl" d="${d}" ${ink} stroke-width="${f1(w * 0.75)}"/>`; };
    return swirl(lx) + swirl(rx) + `<path d="M${f1(mx - k * 0.24)} ${my}q${f1(k * 0.08)} ${f1(-k * 0.11)} ${f1(k * 0.16)} 0t${f1(k * 0.16)} 0t${f1(k * 0.16)} 0" ${ink} stroke-width="${w}"/>`;
  }
  if (mood === "sleep") {
    const lid = x => `M${f1(x - er)} ${ly}q${f1(er)} ${f1(er * 0.75)} ${f1(er * 2)} 0`;
    return cheeks + `<path d="${lid(lx)}${lid(rx)}M${f1(mx - k * 0.1)} ${f1(my - k * 0.02)}q${f1(k * 0.1)} ${f1(k * 0.07)} ${f1(k * 0.2)} 0" ${ink} stroke-width="${w}"/>`;
  }
  const eye = x => `<ellipse cx="${x}" cy="${ly}" rx="${f1(er)}" ry="${f1(er * 1.25)}" fill="#161d27"/><circle cx="${f1(x + er * 0.35)}" cy="${f1(ly - er * 0.45)}" r="${f1(er * 0.4)}" fill="#fff"/><circle cx="${f1(x - er * 0.32)}" cy="${f1(ly + er * 0.5)}" r="${f1(er * 0.18)}" fill="#fff" opacity=".85"/>`;
  return cheeks + `<g class="eyes"><g class="look">${eye(lx)}${eye(rx)}</g></g><path d="M${f1(mx - k * 0.17)} ${f1(my - k * 0.04)}q${f1(k * 0.17)} ${f1(k * 0.16)} ${f1(k * 0.34)} 0" ${ink} stroke-width="${w}"/>`;
};
const CARTOON_CSS = `
/* cartoon look */
:host { --solid:#1f2b3d; --sel:var(--acc); --on-sel:#0b1a2b; }
.scene .pic { filter:drop-shadow(0 6px 10px #0003); }
.pic .eyes { transform-box:fill-box; transform-origin:center; animation:eyeblink 4.7s ease-in-out infinite; } .pic .eyes .look { animation:eyelook 11s ease-in-out infinite; }
.run .pic .eyes .look { animation:eyerun 2.6s ease-in-out infinite alternate; }   /* out cleaning: eyes look the way it is roaming */
@keyframes eyeblink { 0%, 86%, 100% { transform:scaleY(1); } 88% { transform:scaleY(.08); } 90% { transform:scaleY(1.05); } 92% { transform:scaleY(1); } }
@keyframes eyerun { from { transform:translateX(-2.4px); } to { transform:translateX(2.4px); } }
@keyframes eyelook { 0%, 20%, 50%, 70%, 100% { transform:translateX(0); } 25%, 42% { transform:translateX(-2.2px); } 75%, 90% { transform:translateX(2.2px); } }
@media (prefers-reduced-motion: reduce) { .pic .eyes, .pic .eyes .look, .run .pic .eyes .look { animation:none; } }
.pic .swirl { transform-box:fill-box; transform-origin:center; animation:spin 1.5s linear infinite; }
.pic .woozy { transform-box:fill-box; transform-origin:50% 90%; animation:woozy 2.6s ease-in-out infinite alternate; }
@keyframes woozy { from { transform:rotate(-3.5deg); } to { transform:rotate(3.5deg); } }
.pic .dizzy .halo { fill:none; stroke:#b388ff; stroke-width:2.5; opacity:.75; filter:drop-shadow(0 0 4px #b388ff); }
.pic .dizzy .ox { animation:dzx 1.2s ease-in-out infinite alternate; } .pic .dizzy .oy { animation:dzy 1.2s ease-in-out infinite alternate; }
.pic .dizzy .ox.o0 { animation-delay:0s; } .pic .dizzy .oy.o0 { animation-delay:-.6s; } .pic .dizzy .ox.o1 { animation-delay:-.8s; } .pic .dizzy .oy.o1 { animation-delay:-1.4s; } .pic .dizzy .ox.o2 { animation-delay:-1.6s; } .pic .dizzy .oy.o2 { animation-delay:-2.2s; }
@keyframes dzx { from { transform:translateX(-33px); } to { transform:translateX(33px); } }
@keyframes dzy { from { transform:translateY(-9px); } to { transform:translateY(9px); } }
`;
(window.RoborockBuddyLooks ??= {}).cartoon = { robot: CARTOON_ROBOT, face: artFace, css: css => css + CARTOON_CSS,
  dizzy: (tx, ty) => `<g class="dizzy" transform="translate(${tx} ${f1(ty - 13)}) scale(.85)"><ellipse class="halo" rx="33" ry="9"/>${[0, 1, 2].map(i => `<g class="ox o${i}"><g class="oy o${i}"><path d="M0 -7L2 -2.2L7 -2L3 1L4.4 6L0 3.2L-4.4 6L-3 1L-7 -2L-2 -2.2Z" fill="${["#ffd84d", "#d8b4fe", "#ffd84d"][i]}" stroke="${ART_INK}" stroke-width="1.3" stroke-linejoin="round"/></g></g>`).join("")}</g>` };

// dock kinds the card has seen each robot use (washing the mops -> wash), kept in HA user data
const DOCK_KEY = "robot_vac_dock";
// status values that only happen on a dock that washes the mops (V1 robots and Q7)
const WASH_STATUS = /wash|air_drying|mop_drying|mop_cleaning|mop_airdrying/;
const LOOK_KEY = "robot_vac_look", LOOK_WORDS = { es: ["Aspecto", "Dibujo", "Sencillo"], de: ["Aussehen", "Comic", "Schlicht"] };
const CSS = `
:host { --fg:#ffffff; --muted:#c9d8ea; --ok:#5fd38a; --warn:#ffc15e; --bad:#ff7a7a; --acc:#6fc3ff; --acc2:#9b8cff; display:block; }
[hidden] { display:none !important; }
ha-card { position:relative; overflow:hidden; background:var(--vac-card-bg,#2a2a2a); border:1px solid #ffffff22; border-radius:22px; box-shadow:0 10px 30px #0000002e;
  padding:18px; color:var(--fg); container-type:inline-size; -webkit-backdrop-filter:blur(14px); backdrop-filter:blur(14px); }
ha-card::before { content:""; position:absolute; inset:0 0 auto 0; height:120px; pointer-events:none;
  background:radial-gradient(120% 100% at 0% 0%, var(--tint,#6fc3ff) 0%, transparent 60%); opacity:.18; transition:background .4s; }
ha-card.run { --tint:var(--acc); } ha-card.ok { --tint:var(--ok); } ha-card.warn { --tint:var(--warn); } ha-card.bad { --tint:var(--bad); }
.head { position:relative; display:flex; align-items:center; gap:14px; margin-bottom:16px; }
.scene { position:relative; min-height:200px; display:grid; grid-template-columns:minmax(0,1.1fr) minmax(0,1fr); gap:12px; align-items:center; border-radius:16px; padding:12px; overflow:hidden; border:1px solid #ffffff14;
  background:radial-gradient(90% 55% at 50% 100%, #ffffff2e 0%, transparent 70%), linear-gradient(#ffffff08,#00000022); }
.sceneart { position:relative; padding-top:46px; align-self:stretch; display:flex; flex-direction:column; justify-content:flex-end; }
.sceneinfo { min-width:0; } .sceneinfo .lbl:first-child { margin-top:0; }
.sceneinfo .chip { font-size:12px; padding:5px 9px 5px 7px; gap:5px; } .sceneinfo .chip ha-icon { --mdc-icon-size:16px; }
.sceneinfo .life { grid-template-columns:repeat(auto-fill,minmax(58px,1fr)); gap:8px 4px; } .sceneinfo .life .g { width:40px; height:40px; } .sceneinfo .life div { font-size:10.5px; }
@container (max-width:560px) { .scene { grid-template-columns:1fr; } }
.nametag { position:absolute; left:0; top:0; display:flex; align-items:center; gap:7px; padding:7px 13px 7px 10px; border-radius:10px;
  background:var(--fg); color:#0b1a2e; font-weight:800; font-size:15px; letter-spacing:-.01em; box-shadow:0 2px 8px #0003; }
.nametag ha-icon { --mdc-icon-size:18px; color:var(--tint,#6fc3ff); }
button.nametag { border:0; cursor:pointer; font-family:inherit; } button.nametag .pen { --mdc-icon-size:15px; color:#0b1a2e66; margin-left:2px; }
.namegrp { margin-top:12px; } .namegrp .chipset button { flex:1 1 auto; font-size:13px; padding:8px 10px; }
.scene .pic { overflow:visible; max-width:440px; margin:0 auto; display:block; width:100%; height:auto; }
.pic .lidar { fill:var(--tint,#6fc3ff); } .pic .led { fill:var(--tint,#5fd38a); }
.pic .sbrush { transform-box:view-box; }
.run .pic .sbrush { animation:spin .5s linear infinite; }
.run .pic .bob { animation:roam 2.6s ease-in-out infinite alternate; }
.pic .fx.trail, .pic .fx.dots { animation:fade 1.4s ease-in-out infinite alternate; }
.pic .fx.warm path { animation:rise 2s ease-in-out infinite; } .pic .fx.warm path:nth-child(2) { animation-delay:.6s; } .pic .fx.warm path:nth-child(3) { animation-delay:1.2s; }
.pic .fx.drops path { animation:drip 1.1s ease-in infinite; } .pic .fx.drops path:nth-child(2) { animation-delay:.35s; } .pic .fx.drops path:nth-child(3) { animation-delay:.7s; }
.pic .fx.swirl { transform-box:view-box; animation:spin 1.6s linear infinite; }
.pic .fx.dust .puff { opacity:0; transform-box:fill-box; transform-origin:center; animation:puff 1.8s ease-out infinite; }
.pic .fx.dust .l { --dx:-34px; } .pic .fx.dust .r { --dx:34px; }
@keyframes puff { 0% { opacity:0; transform:translate(0,0) scale(.5); } 20% { opacity:1; } 100% { opacity:0; transform:translate(var(--dx),-12px) scale(1.25); } }
.pic .fx.bolt, .pic .led, .pic .fx.alertb { animation:blink 1.6s ease-in-out infinite; }
@keyframes spin { to { transform:rotate(360deg); } }
@keyframes roam { from { transform:translateX(-10px); } to { transform:translateX(14px); } }
@keyframes fade { from { opacity:.15; } to { opacity:.7; } }
@keyframes rise { 0% { opacity:0; transform:translateY(6px); } 40% { opacity:1; } 100% { opacity:0; transform:translateY(-8px); } }
@keyframes drip { 0% { opacity:0; transform:translateY(-6px); } 30% { opacity:1; } 100% { opacity:0; transform:translateY(14px); } }
.title { min-width:0; flex:1; }
.name { font-weight:800; font-size:21px; letter-spacing:-.01em; line-height:1.15; overflow:hidden; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; }
.status { display:flex; align-items:center; gap:7px; margin-top:3px; font-size:14px; color:var(--muted); min-width:0; }
.status b { color:var(--fg); font-weight:700; white-space:nowrap; } .status span { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.dot { width:9px; height:9px; border-radius:50%; background:var(--tint,#9fb0c3); flex:none; box-shadow:0 0 0 3px #ffffff14; }
.run .dot { animation:blink 1.2s ease-in-out infinite; } @keyframes blink { 50% { opacity:.35; } }
.ring { position:relative; width:58px; height:58px; flex:none; }
.ring svg { width:100%; height:100%; transform:rotate(-90deg); }
.ring circle { fill:none; stroke-width:5; } .ring .bg { stroke:#ffffff22; } .ring .fg { stroke:var(--ok); stroke-linecap:round; transition:stroke-dashoffset .6s, stroke .3s; }
.ring b { position:absolute; inset:0; display:grid; place-items:center; font-size:14px; font-variant-numeric:tabular-nums; }
.ring ha-icon { position:absolute; right:-2px; bottom:-2px; --mdc-icon-size:18px; color:var(--warn); background:#0b1a2e; border-radius:50%; }
.prog { height:4px; border-radius:2px; background:#ffffff1f; overflow:hidden; margin:-6px 0 14px; }
.prog i { display:block; height:100%; width:0; background:linear-gradient(90deg,var(--acc),var(--acc2)); transition:width .6s; }
.body { position:relative; display:grid; grid-template-columns:minmax(0,1.35fr) minmax(0,1fr); grid-template-areas:"map ctrls"; gap:18px; }
.body > .panel { grid-area:map; } .ctrls { grid-area:ctrls; min-width:0; }
@container (max-width:640px) { .body { grid-template-columns:1fr; grid-template-areas:"map" "ctrls"; } .scene { min-height:0; } }
.panel { display:flex; flex-direction:column; background:#0000001f; border:1px solid #ffffff14; border-radius:16px; padding:12px; }
.map { position:relative; flex:1; min-height:var(--vac-map-height,300px); margin-top:14px; border-radius:12px; background:#00000033; min-height:220px; display:flex; align-items:center; justify-content:center; overflow:hidden; }
.map img { position:absolute; inset:8px; width:calc(100% - 16px); height:calc(100% - 16px); object-fit:contain; }   /* the map fills its box; its empty border is trimmed off */
.map .hint { position:absolute; left:50%; bottom:10px; transform:translateX(-50%); display:flex; align-items:center; gap:8px; max-width:calc(100% - 20px); padding:6px 8px 6px 12px; border-radius:999px; background:#0b1a2ee8; color:#fff; font-size:13px; font-weight:700; white-space:nowrap; }
.map .hint[hidden] { display:none; } .map .hint.quiet { padding:0; background:none; left:auto; right:10px; transform:none; }
.map .hint span { overflow:hidden; text-overflow:ellipsis; } .map .hint button { all:unset; cursor:pointer; padding:3px 10px; border-radius:999px; background:#ffffff26; font-size:12px; font-weight:700; color:#fff; } .map .hint.quiet button { background:#0b1a2ecc; color:var(--muted); }
.map.linking { cursor:crosshair; outline:2px solid #ffd84d; outline-offset:-2px; }
.map .none { color:var(--muted); font-size:14px; padding:20px; text-align:center; }
.map .tag { position:absolute; left:10px; top:10px; font-size:12px; font-weight:700; padding:4px 10px; border-radius:999px; background:#0b1a2ecc; color:var(--muted);
  display:flex; align-items:center; gap:5px; } .map .tag ha-icon { --mdc-icon-size:15px; }
.map .tag.live { color:var(--fg); } .map .tag.live::before { content:""; width:7px; height:7px; border-radius:50%; background:var(--bad); animation:blink 1.2s infinite; }
.lbl { font-size:11px; text-transform:uppercase; letter-spacing:.08em; color:var(--muted); font-weight:800; margin:16px 0 8px; display:flex; align-items:center; gap:8px; }
.lbl::after { content:""; flex:1; height:1px; background:#ffffff1a; }
button { font:inherit; color:var(--fg); background:var(--vac-btn-bg,#ffffff1f); border:1px solid #ffffff22; border-radius:12px; cursor:pointer;
  transition:background .15s, border-color .15s, transform .1s; -webkit-tap-highlight-color:transparent; }
button:hover:not(:disabled) { border-color:#ffffff55; } button:active:not(:disabled) { transform:scale(.97); }
button:disabled { opacity:.38; cursor:default; }
button ha-icon { --mdc-icon-size:20px; }
.rooms { display:flex; flex-wrap:wrap; gap:4px; padding:4px; border-radius:14px; background:#0000002e; border:1px solid #ffffff12; }
.rooms button { flex:1 1 84px; min-width:0; display:flex; flex-direction:column; align-items:center; gap:2px; border-radius:10px; padding:7px 4px; font-size:12px; font-weight:700;
  background:transparent; border-color:transparent; color:var(--muted); }
.rooms button ha-icon { --mdc-icon-size:20px; }
.rooms button.on { background:var(--fg); color:#0b1a2e; box-shadow:0 2px 8px #0003; }
.go { width:100%; margin-top:12px; padding:12px; display:flex; align-items:center; justify-content:center; gap:8px; font-size:15px; font-weight:800;
  background:var(--fg); border:0; color:#0b1a2e; box-shadow:0 2px 8px #0003; }
.go:disabled { background:#ffffff14; color:var(--muted); box-shadow:none; opacity:1; }
.gorow { display:flex; gap:8px; margin-top:12px; } .gorow .go { margin-top:0; flex:1; min-width:0; }
.zbtn { flex:0 0 auto; display:flex; align-items:center; gap:6px; padding:0 14px; font-size:13px; font-weight:800; }
.zbtn.on { background:#ffd84d; color:#0b1a2e; border-color:transparent; }
/* walls + no-go zones: tool bar above the rooms, panel in place of the rooms while drawing */
.mtools { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:4px; padding:4px; border-radius:14px; background:#0000002e; border:1px solid #ffffff12; margin-top:16px; }
.mtools button { background:transparent; border-color:transparent; padding:8px 4px; display:flex; flex-direction:column; align-items:center; gap:2px; font-size:12px; font-weight:700; color:var(--muted); }
.mtools button ha-icon { --mdc-icon-size:20px; } .mtools button.on { background:var(--fg); color:#0b1a2e; box-shadow:0 2px 8px #0003; }
.rulesp { display:flex; flex-direction:column; gap:10px; margin-top:12px; }
.rulesp .help { font-size:13px; color:var(--muted); line-height:1.45; }
.rcount { display:flex; gap:8px; } .rcount span { flex:1; padding:8px 10px; border-radius:12px; background:#0000002e; border:1px solid #ffffff12; font-size:12px; color:var(--muted); }
.rcount b { display:block; color:var(--fg); font-size:16px; }
.rwarn { font-size:12.5px; line-height:1.4; color:#ffd2d2; background:#ff5a5a1f; border:1px solid #ff5a5a55; border-radius:12px; padding:8px 10px; }
.rsave { padding:12px; font-size:15px; font-weight:800; background:#ff5a5a; color:#fff; border:0; display:flex; align-items:center; justify-content:center; gap:8px; }
.rsave:disabled { background:#ffffff14; color:var(--muted); box-shadow:none; opacity:1; }
.rstate { font-size:12.5px; color:var(--muted); min-height:1em; } .rstate.ok { color:#9ff0b9; } .rstate.bad { color:var(--bad); }
.map.ruling { cursor:crosshair; touch-action:none; outline:2px solid #ff5a5a; outline-offset:-2px; }
.map svg.rules { position:absolute; inset:0; width:100%; height:100%; pointer-events:none; z-index:1; }
.map svg.rules .hit { pointer-events:stroke; cursor:move; } .map svg.rules .mv { pointer-events:all; cursor:move; } .map svg.rules .xb { pointer-events:all; cursor:pointer; }
.map svg.rules .hd { pointer-events:all; cursor:grab; }
.map.zoning { cursor:crosshair; touch-action:none; outline:2px solid #ffd84d; outline-offset:-2px; }
.map .zone { position:absolute; border:2px solid #ffd84d; background:#ffd84d38; border-radius:4px; pointer-events:none; box-sizing:border-box; }
.map .zone b { position:absolute; top:-2px; right:-2px; width:24px; height:24px; border-radius:0 2px 0 8px; background:#ffd84d; color:#0b1a2e; display:grid; place-items:center;
  font-size:16px; line-height:1; cursor:pointer; pointer-events:auto; } .map .zone.draft { border-style:dashed; }
.acts { display:grid; grid-template-columns:1.6fr 1fr 1fr; gap:8px; }
.acts button { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:3px; padding:10px 6px; font-size:13px; font-weight:700; }
.acts .main { flex-direction:row; gap:8px; font-size:16px; font-weight:800; background:var(--fg); color:#0b1a2e; border-color:var(--fg); }
.acts .main ha-icon { --mdc-icon-size:26px; }
.acts .main.pause { background:var(--warn); border-color:var(--warn); }
.stats { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px; margin-top:10px; }
.stat { display:flex; gap:8px; align-items:center; background:#ffffff10; border-radius:12px; padding:9px 10px; min-width:0; }
.stat ha-icon { --mdc-icon-size:20px; color:var(--acc); flex:none; }
.stat div { min-width:0; } .stat span { display:block; font-size:10.5px; text-transform:uppercase; letter-spacing:.06em; color:var(--muted); }
.stat b { display:block; font-size:15px; font-variant-numeric:tabular-nums; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.seg { display:flex; gap:4px; padding:4px; border-radius:14px; background:#0000002e; border:1px solid #ffffff12; }
.seg button { flex:1; min-width:0; display:flex; flex-direction:column; align-items:center; gap:2px; padding:7px 2px; font-size:12px; font-weight:700;
  background:transparent; border-color:transparent; color:var(--muted); border-radius:10px; }
.seg button span { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:100%; }
.seg button.on { background:var(--fg); color:#0b1a2e; box-shadow:0 2px 8px #0003; }
.seg.dim { opacity:.4; pointer-events:none; } .lbl small { text-transform:none; letter-spacing:0; font-weight:600; }
.chips { display:flex; flex-wrap:wrap; gap:7px; }
.chip { display:flex; align-items:center; gap:7px; padding:6px 11px 6px 8px; border-radius:999px; background:#ffffff12; font-size:13px; }
.chip ha-icon { --mdc-icon-size:18px; color:var(--ok); } .chip span { color:var(--muted); } .chip b { font-weight:700; }
.chip.warn ha-icon, .chip.warn b { color:var(--warn); } .chip.bad ha-icon, .chip.bad b { color:var(--bad); } .chip.run ha-icon { color:var(--acc); }
.bin { display:flex; align-items:center; gap:10px; margin-top:14px; padding:10px 12px; border-radius:14px; background:#ffffff12; font-size:14px; }
.bin.full { background:#ffc15e2e; color:var(--warn); }
.bin span { flex:1; } .bin button { padding:6px 12px; font-weight:700; }
.bin[hidden] { display:none; }
.life { display:grid; grid-template-columns:repeat(auto-fill,minmax(68px,1fr)); gap:10px 6px; }
.life div { display:flex; flex-direction:column; align-items:center; gap:4px; text-align:center; font-size:11.5px; color:var(--muted); }
.life .g { position:relative; width:46px; height:46px; }
.life svg { width:100%; height:100%; transform:rotate(-90deg); } .life circle { fill:none; stroke-width:4; } .life .bg { stroke:#ffffff1c; }
.life .g ha-icon { position:absolute; inset:0; margin:auto; --mdc-icon-size:18px; color:var(--fg); }
.life small { font-size:11px; color:var(--fg); font-weight:700; font-variant-numeric:tabular-nums; }
.alert { display:flex; align-items:center; gap:10px; margin:-4px 0 14px; padding:10px 12px; border-radius:14px; background:#ff7a7a2e; border:1px solid #ff7a7a66; font-size:14px; }
.alert ha-icon { color:var(--bad); --mdc-icon-size:22px; flex:none; } .alert b { color:#fff; }
@container (max-width:420px) { .seg button { font-size:11px; padding:6px 0; } .name { font-size:19px; } }
.err { color:var(--bad); font-size:13px; min-height:1em; margin-top:10px; }
.setup { color:var(--muted); line-height:1.6; font-size:15px; }
@media (prefers-reduced-motion: reduce) { .pic *, .pic, .run .dot, .map .tag.live::before { animation:none !important; } }
/* layout: status column + the map in a pop-up */
.rooms .ord { width:20px; height:20px; border-radius:50%; background:#0b1a2e; color:#fff; display:grid; place-items:center; font-size:12px; font-weight:800; line-height:1; }
.mov .rooms .ord { width:28px; height:28px; font-size:16px; }
.split .ctrls { display:flex; flex-direction:column; gap:10px; }
.split .ctrls > .lbl { margin-bottom:-4px; }
.split .head.inside { margin:0; padding:10px 12px; background:#0000001f; border:1px solid #ffffff14; border-radius:14px; }
.split .head.inside .name { display:none; }
.split .head.inside .status { font-size:16px; }
.split .bottomacts { margin-top:auto; display:flex; flex-direction:column; gap:8px; }
.mpop .panel { justify-content:space-between; }
.mpop .scene { flex:1; }
.mpop .body { align-items:stretch; }
.mpop .panel > .stats { margin-top:12px; }
.mpop .panel > #schedwrap .lbl { margin-top:14px; }
.maplaunch { margin-top:14px; display:flex; align-items:center; gap:14px; padding:16px 18px; border-radius:16px; text-align:left; background:var(--fg); color:#0b1a2e; border:0; box-shadow:0 2px 8px #0003; }
.maplaunch > ha-icon { --mdc-icon-size:34px; color:var(--tint,#6fc3ff); }
.maplaunch span { flex:1; min-width:0; display:flex; flex-direction:column; gap:2px; }
.maplaunch b { font-size:20px; font-weight:800; } .maplaunch small { font-size:14px; font-weight:600; color:#0b1a2eaa; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.maplaunch .chev { --mdc-icon-size:28px; color:#0b1a2e; }
.mov { position:absolute; inset:0; z-index:5; display:flex; flex-direction:column; gap:14px; padding:18px; box-sizing:border-box;
  background:#0d1f36f2; -webkit-backdrop-filter:blur(10px); backdrop-filter:blur(10px); border-radius:inherit; }
.movhead { display:flex; align-items:center; gap:12px; } .movhead b { flex:1; font-size:22px; font-weight:800; }
.movx { width:48px; height:48px; border-radius:50%; display:grid; place-items:center; padding:0; } .movx ha-icon { --mdc-icon-size:26px; }
.movbody { flex:1; min-height:0; display:grid; grid-template-columns:minmax(0,1.7fr) minmax(0,1fr); gap:18px; }
.movmap { display:flex; flex-direction:column; min-height:0; } .movmap .map { flex:1; margin-top:0; min-height:0; }
.movside { display:flex; flex-direction:column; min-width:0; overflow-y:auto; } .movside .lbl:first-child { margin-top:0; }
.mov .rooms { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:6px; padding:6px; }
.mov .rooms button { padding:14px 6px; font-size:16px; gap:5px; } .mov .rooms button ha-icon { --mdc-icon-size:28px; }
.mov .gorow { flex-direction:column; margin-top:14px; } .mov .go { padding:18px; font-size:18px; }
.mov .zbtn { padding:16px; justify-content:center; font-size:17px; } .mov .zbtn ha-icon { --mdc-icon-size:24px; }
.mov .mtools { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:4px; padding:4px; border-radius:14px; background:#0000002e; border:1px solid #ffffff12; margin-bottom:12px; }
.mov .mtools button { background:transparent; border-color:transparent; padding:11px 4px; display:flex; flex-direction:column; align-items:center; gap:4px; font-size:14px; font-weight:700; color:var(--muted); }
.mov .mtools button ha-icon { --mdc-icon-size:24px; } .mov .mtools button.on { background:var(--fg); color:#0b1a2e; }
.mov .zbtn { display:none !important; }
.mov .maphelp { margin-top:12px; font-size:13.5px; color:var(--muted); line-height:1.4; }
.body > .panel, .body > .ctrls { min-width:0; }
@container (max-width:640px) { .movbody { display:flex; flex-direction:column; overflow-y:auto; } .movmap { flex:none; } .movmap .map { flex:none; height:min(80vw,380px); }
  .movside { overflow:visible; } .mov { padding:12px; gap:10px; } .maplaunch small { white-space:normal; } }
`;

// find a vacuum by a regex on its entity id, friendly name or device (name, name_by_user, model) - used when there are two robots
const findVac = (h, find) => {
  const re = new RegExp(find, "i");
  return Object.keys(h.states).find(e => {
    if (!e.startsWith("vacuum.")) return false;
    const d = h.devices?.[h.entities?.[e]?.device_id] || {};
    return [e, h.states[e].attributes.friendly_name, d.name, d.name_by_user, d.model].some(x => x && re.test(x));
  }) || null;
};

// ---------- Languages (1.4.0) ----------
// The card is written in English. After it draws, every bit of its own text is swapped for the chosen language:
// Home Assistant's language, or `language: es` / `de` / `en` in the card's settings. Room names, robot names and
// anything else that comes from your Home Assistant are left as they are. A phrase without a translation stays
// in English, so nothing can go blank. To add a language, copy the `es` block and translate the right-hand side.
const I18N = {
  es: {
    // status
    "Cleaning": "Limpiando", "Going home": "Volviendo a la base", "Paused": "En pausa", "Docked": "En la base", "Idle": "En espera",
    "Needs help": "Necesita ayuda", "Charging": "Cargando", "Fully charged": "Carga completa", "Emptying the bin": "Vaciando el depósito",
    "Washing the mops": "Lavando las mopas", "Going to wash the mops": "Va a lavar las mopas", "Drying the mops": "Secando las mopas",
    "Docking": "Acoplándose", "Mapping": "Creando mapa", "Spot cleaning": "Limpieza puntual", "Mopping": "Fregando", "Updating": "Actualizando",
    "It's stuck": "Se ha atascado", "It's stuck.": "Se ha atascado.", "Sort it out, then press Clean all or Dock.": "Soluciónalo y pulsa Limpiar todo o Base.",
    // main controls
    "Clean all": "Limpiar todo", "Pause": "Pausa", "Resume": "Reanudar", "Dock": "Base", "Rooms": "Habitaciones", "Zone": "Zona",
    "Pick rooms to clean": "Elige habitaciones", "Draw a box on the map": "Dibuja un recuadro en el mapa", "Map": "Mapa",
    "Draw boxes on the map and clean just those": "Dibuja recuadros en el mapa y limpia solo eso",
    "Suction": "Succión", "Clean with": "Limpiar con", "Mop water": "Agua de la mopa", "Cleaning pattern": "Patrón de limpieza",
    "for mopping": "para fregar", "Area": "Área", "Battery": "Batería", "Care": "Mantenimiento", "Schedule": "Programación",
    "Vacuum": "Aspirar", "Vac + mop": "Aspirar + fregar", "Mop": "Fregar", "Hoover": "Aspirar", "Hoover + mop": "Aspirar + fregar",
    "Quiet": "Silencioso", "Balanced": "Equilibrado", "Turbo": "Turbo", "Max": "Máx.", "Max+": "Máx.+", "Off": "Apagado",
    "Low": "Bajo", "Medium": "Medio", "High": "Alto", "Mild": "Suave", "Moderate": "Moderado", "Intense": "Intenso",
    "Standard": "Estándar", "Deep": "Profundo", "Deep+": "Profundo+", "Fast": "Rápido", "Gentle": "Suave", "Strong": "Fuerte",
    // zones, walls, no-go zones
    "Tap for a 1 m box, or drag one over the bit to clean": "Toca para un recuadro de 1 m, o arrastra sobre la zona a limpiar",
    "Drag another, or press Clean": "Dibuja otro, o pulsa Limpiar", "Too small. Drag a bigger box": "Demasiado pequeño. Dibuja un recuadro mayor",
    "Wait till it stops, then press Zone again": "Espera a que pare y pulsa Zona otra vez", "Remove this zone": "Quitar esta zona",
    "The map changed. Press Zone again to redraw.": "El mapa ha cambiado. Pulsa Zona otra vez para redibujar.",
    "The map changed. Close and open the map, then try again.": "El mapa ha cambiado. Cierra y abre el mapa y vuelve a intentarlo.",
    "Can't find the robot on the map": "No encuentro el robot en el mapa",
    "Can't line the map up with the robot yet. Let it sit still on the dock, then try again.": "Aún no puedo alinear el mapa con el robot. Déjalo quieto en la base y vuelve a intentarlo.",
    "This robot can't do zone cleaning from Home Assistant.": "Este robot no admite limpieza por zonas desde Home Assistant.",
    "Wall": "Pared", "Walls": "Paredes", "No-go": "Prohibida", "No-go zones": "Zonas prohibidas", "Save to robot": "Guardar en el robot",
    "Not saved yet": "Sin guardar", "Nothing saved from here yet": "Aún no se ha guardado nada desde aquí",
    "Tap the map for a 1 m box, or drag to draw one. Drag a box to move it, drag a white corner to resize it, × removes it.": "Toca el mapa para un recuadro de 1 m, o arrastra para dibujarlo. Arrastra un recuadro para moverlo, una esquina blanca para cambiar su tamaño; × lo quita.",
    "Tap the map for a 1 m wall, or drag to draw one. Drag a line to move it, drag a white dot to stretch or turn it, × removes it.": "Toca el mapa para una pared de 1 m, o arrastra para dibujarla. Arrastra una línea para moverla, un punto blanco para alargarla o girarla; × la quita.",
    "Saving replaces": "Al guardar se sustituyen", "walls and no-go zones on this robot, including any drawn in the Roborock app.": "paredes y zonas prohibidas de este robot, incluidas las dibujadas en la app de Roborock.",
    "It's on the dock. Carry it up first, then press again.": "Está en la base. Súbelo primero y vuelve a pulsar.",
    // map and rooms
    "Loading rooms…": "Cargando habitaciones…", "Couldn't load rooms.": "No se pudieron cargar las habitaciones.",
    "No rooms yet. Name them in the Roborock app.": "Aún no hay habitaciones. Ponles nombre en la app de Roborock.",
    "The robot didn't take it.": "El robot no lo aceptó.",
    // care and dock
    "Main brush": "Cepillo principal", "Side brush": "Cepillo lateral", "Filter": "Filtro", "Sensors": "Sensores", "Dock strainer": "Filtro de la base",
    "Clean water": "Agua limpia", "Water box": "Depósito de agua", "Mop pads": "Almohadillas", "Mops": "Mopas", "Refill": "Rellenar",
    "Fitted": "Puestas", "Not fitted": "Sin poner", "Dry": "Secas", "OK": "OK", "Emptied": "Vaciado", "Bin emptied": "Depósito vaciado",
    "Press Emptied the next time you empty the bin": "Pulsa Vaciado la próxima vez que vacíes el depósito", "Check the dock's tanks.": "Revisa los depósitos de la base.",
    // schedule
    "New programme": "Nuevo programa", "Edit programme": "Editar programa", "New": "Nuevo", "Name": "Nombre", "Time": "Hora", "Days": "Días",
    "Steps (one after another)": "Pasos (uno tras otro)", "Add a step": "Añadir paso", "Passes": "Pasadas", "Once": "Una", "Twice": "Dos",
    "Save": "Guardar", "Cancel": "Cancelar", "Delete": "Eliminar", "Move up": "Subir", "Remove step": "Quitar paso", "all": "todas",
    "Every day": "Todos los días", "Weekdays": "Entre semana", "Weekends": "Fines de semana", "Weekend": "Fin de semana", "Morning": "Mañana", "Lunchtime": "Mediodía",
    "Morning hoover": "Aspirado de la mañana", "Lunchtime kitchen": "Cocina a mediodía", "Weekend deep clean": "Limpieza a fondo del fin de semana",
    "e.g. Morning hoover": "p. ej. Aspirado de la mañana",
    "No programmes yet. Start from a suggestion or make your own.": "Aún no hay programas. Empieza con una sugerencia o crea el tuyo.",
    "Set up separately in Home Assistant": "Configurado aparte en Home Assistant", "Made by the Roborock Buddy Card's schedule. Edit it there.": "Creado por la programación de Roborock Buddy Card. Edítalo allí.",
    "Mopping needs the dock switched on, so it can wash the pads afterwards.": "Para fregar, la base tiene que estar encendida para lavar las mopas después.",
    "Give it a name.": "Ponle un nombre.", "Pick at least one day.": "Elige al menos un día.", "Every step needs at least one room.": "Cada paso necesita al menos una habitación.",
    "Only a Home Assistant admin can change schedules.": "Solo un administrador de Home Assistant puede cambiar la programación.",
    "Couldn't save": "No se pudo guardar", "Couldn't delete it": "No se pudo eliminar", "Saving…": "Guardando…", "everywhere": "en todas partes",
    // name your robot
    "Name your robot": "Ponle nombre a tu robot", "Pick or type a name.": "Elige o escribe un nombre.", "Type your own": "Escribe el tuyo",
    "Changes the name in Home Assistant. The Roborock app keeps its own name.": "Cambia el nombre en Home Assistant. La app de Roborock mantiene el suyo.",
    "Funny & puns": "Divertidos", "Cute & pet-inspired": "Tiernos y de mascota", "Formal butlers & classy": "Mayordomos con clase", "Sci-fi & pop culture": "Ciencia ficción y cultura pop",
    "Find": "Buscar", "Robot": "Robot", "Not now": "Ahora no", "Wrong room?": "¿Habitación equivocada?",
  },
  de: {
    "Cleaning": "Reinigt", "Going home": "Fährt zur Station", "Paused": "Pausiert", "Docked": "In der Station", "Idle": "Bereit",
    "Needs help": "Braucht Hilfe", "Charging": "Lädt", "Fully charged": "Voll geladen", "Emptying the bin": "Leert den Behälter",
    "Washing the mops": "Wäscht die Mopps", "Going to wash the mops": "Fährt zum Moppwaschen", "Drying the mops": "Trocknet die Mopps",
    "Docking": "Dockt an", "Mapping": "Erstellt Karte", "Spot cleaning": "Spot-Reinigung", "Mopping": "Wischt", "Updating": "Aktualisiert",
    "It's stuck": "Steckt fest", "It's stuck.": "Steckt fest.", "Sort it out, then press Clean all or Dock.": "Beheben und dann Alles reinigen oder Station drücken.",
    "Clean all": "Alles reinigen", "Pause": "Pause", "Resume": "Fortsetzen", "Dock": "Station", "Rooms": "Räume", "Zone": "Zone",
    "Pick rooms to clean": "Räume auswählen", "Draw a box on the map": "Rechteck auf der Karte zeichnen", "Map": "Karte",
    "Draw boxes on the map and clean just those": "Rechtecke auf der Karte zeichnen und nur diese reinigen",
    "Suction": "Saugstärke", "Clean with": "Reinigen mit", "Mop water": "Wassermenge", "Cleaning pattern": "Reinigungsmuster",
    "for mopping": "beim Wischen", "Area": "Fläche", "Battery": "Akku", "Care": "Pflege", "Schedule": "Zeitplan",
    "Vacuum": "Saugen", "Vac + mop": "Saugen + Wischen", "Mop": "Wischen", "Hoover": "Saugen", "Hoover + mop": "Saugen + Wischen",
    "Quiet": "Leise", "Balanced": "Normal", "Turbo": "Turbo", "Max": "Max", "Max+": "Max+", "Off": "Aus",
    "Low": "Niedrig", "Medium": "Mittel", "High": "Hoch", "Mild": "Mild", "Moderate": "Mittel", "Intense": "Intensiv",
    "Standard": "Standard", "Deep": "Gründlich", "Deep+": "Gründlich+", "Fast": "Schnell", "Gentle": "Sanft", "Strong": "Stark",
    "Tap for a 1 m box, or drag one over the bit to clean": "Tippen für ein 1-m-Rechteck oder über den Bereich ziehen",
    "Drag another, or press Clean": "Weiteres zeichnen oder Reinigen drücken", "Too small. Drag a bigger box": "Zu klein. Größeres Rechteck ziehen",
    "Wait till it stops, then press Zone again": "Warten, bis er anhält, dann erneut Zone drücken", "Remove this zone": "Diese Zone entfernen",
    "The map changed. Press Zone again to redraw.": "Die Karte hat sich geändert. Zone erneut drücken.",
    "The map changed. Close and open the map, then try again.": "Die Karte hat sich geändert. Karte schließen, öffnen und erneut versuchen.",
    "Can't find the robot on the map": "Roboter nicht auf der Karte gefunden",
    "Can't line the map up with the robot yet. Let it sit still on the dock, then try again.": "Karte und Roboter passen noch nicht zusammen. Roboter in der Station stehen lassen und erneut versuchen.",
    "This robot can't do zone cleaning from Home Assistant.": "Dieser Roboter unterstützt keine Zonenreinigung aus Home Assistant.",
    "Wall": "Wand", "Walls": "Wände", "No-go": "Sperrzone", "No-go zones": "Sperrzonen", "Save to robot": "Auf Roboter speichern",
    "Not saved yet": "Noch nicht gespeichert", "Nothing saved from here yet": "Von hier noch nichts gespeichert",
    "Tap the map for a 1 m box, or drag to draw one. Drag a box to move it, drag a white corner to resize it, × removes it.": "Auf die Karte tippen für ein 1-m-Rechteck oder eines aufziehen. Rechteck ziehen zum Verschieben, weiße Ecke ziehen für die Größe, × entfernt es.",
    "Tap the map for a 1 m wall, or drag to draw one. Drag a line to move it, drag a white dot to stretch or turn it, × removes it.": "Auf die Karte tippen für eine 1-m-Wand oder eine aufziehen. Linie ziehen zum Verschieben, weißen Punkt ziehen zum Verlängern oder Drehen, × entfernt sie.",
    "Saving replaces": "Speichern ersetzt", "walls and no-go zones on this robot, including any drawn in the Roborock app.": "Wände und Sperrzonen auf diesem Roboter, auch die in der Roborock-App gezeichneten.",
    "It's on the dock. Carry it up first, then press again.": "Er steht in der Station. Erst hochtragen, dann erneut drücken.",
    "Loading rooms…": "Räume werden geladen…", "Couldn't load rooms.": "Räume konnten nicht geladen werden.",
    "No rooms yet. Name them in the Roborock app.": "Noch keine Räume. Benenne sie in der Roborock-App.",
    "The robot didn't take it.": "Der Roboter hat es nicht angenommen.",
    "Main brush": "Hauptbürste", "Side brush": "Seitenbürste", "Filter": "Filter", "Sensors": "Sensoren", "Dock strainer": "Stationssieb",
    "Clean water": "Frischwasser", "Water box": "Wassertank", "Mop pads": "Wischpads", "Mops": "Mopps", "Refill": "Nachfüllen",
    "Fitted": "Eingesetzt", "Not fitted": "Nicht eingesetzt", "Dry": "Trocken", "OK": "OK", "Emptied": "Geleert", "Bin emptied": "Behälter geleert",
    "Press Emptied the next time you empty the bin": "Beim nächsten Leeren des Behälters Geleert drücken", "Check the dock's tanks.": "Tanks der Station prüfen.",
    "New programme": "Neues Programm", "Edit programme": "Programm bearbeiten", "New": "Neu", "Name": "Name", "Time": "Uhrzeit", "Days": "Tage",
    "Steps (one after another)": "Schritte (nacheinander)", "Add a step": "Schritt hinzufügen", "Passes": "Durchgänge", "Once": "Einmal", "Twice": "Zweimal",
    "Save": "Speichern", "Cancel": "Abbrechen", "Delete": "Löschen", "Move up": "Nach oben", "Remove step": "Schritt entfernen", "all": "alle",
    "Every day": "Täglich", "Weekdays": "Werktags", "Weekends": "Am Wochenende", "Weekend": "Wochenende", "Morning": "Morgens", "Lunchtime": "Mittags",
    "Morning hoover": "Morgens saugen", "Lunchtime kitchen": "Küche am Mittag", "Weekend deep clean": "Großputz am Wochenende",
    "e.g. Morning hoover": "z. B. Morgens saugen",
    "No programmes yet. Start from a suggestion or make your own.": "Noch keine Programme. Starte mit einem Vorschlag oder erstelle eins.",
    "Set up separately in Home Assistant": "Separat in Home Assistant eingerichtet", "Made by the Roborock Buddy Card's schedule. Edit it there.": "Vom Zeitplan der Roborock Buddy Card erstellt. Dort bearbeiten.",
    "Mopping needs the dock switched on, so it can wash the pads afterwards.": "Zum Wischen muss die Station eingeschaltet sein, damit sie die Mopps danach waschen kann.",
    "Give it a name.": "Gib ihm einen Namen.", "Pick at least one day.": "Wähle mindestens einen Tag.", "Every step needs at least one room.": "Jeder Schritt braucht mindestens einen Raum.",
    "Only a Home Assistant admin can change schedules.": "Nur ein Home-Assistant-Admin kann Zeitpläne ändern.",
    "Couldn't save": "Speichern fehlgeschlagen", "Couldn't delete it": "Löschen fehlgeschlagen", "Saving…": "Speichert…", "everywhere": "überall",
    "Name your robot": "Gib deinem Roboter einen Namen", "Pick or type a name.": "Wähle oder tippe einen Namen.", "Type your own": "Eigenen eingeben",
    "Changes the name in Home Assistant. The Roborock app keeps its own name.": "Ändert den Namen in Home Assistant. Die Roborock-App behält ihren eigenen.",
    "Funny & puns": "Lustig & Wortspiele", "Cute & pet-inspired": "Niedlich & tierisch", "Formal butlers & classy": "Butler & edel", "Sci-fi & pop culture": "Sci-Fi & Popkultur",
    "Find": "Suchen", "Robot": "Roboter", "Not now": "Nicht jetzt", "Wrong room?": "Falscher Raum?",
  },
};
// robot and dock error codes from Home Assistant's Roborock integration (shown as "main brush jammed" etc.)
for (const [l, d] of Object.entries({"es": {"Map, rooms & zones": "Mapa, habitaciones y zonas", "Pick rooms or draw zones to clean": "Elige habitaciones o dibuja zonas", "Map": "Mapa", "Close": "Cerrar", "Care": "Cuidado", "Tap rooms in the order you want them cleaned (1, 2, 3…), then Clean. Tap a room again to take it out.": "Toca las habitaciones en el orden en que quieres limpiarlas (1, 2, 3…) y pulsa Limpiar. Vuelve a tocar una para quitarla."}, "de": {"Map, rooms & zones": "Karte, Räume & Zonen", "Pick rooms or draw zones to clean": "Räume wählen oder Zonen zeichnen", "Map": "Karte", "Close": "Schließen", "Care": "Pflege", "Tap rooms in the order you want them cleaned (1, 2, 3…), then Clean. Tap a room again to take it out.": "Räume in der gewünschten Reihenfolge antippen (1, 2, 3…), dann reinigen. Nochmal tippen entfernt einen Raum."}})) for (const [k, v] of Object.entries(d)) I18N[l][k] ??= v;   // words for the pop-up
const I18N_ERR = {
  es: { "main brush jammed": "cepillo principal atascado", "side brush jammed": "cepillo lateral atascado", "side brush error": "error del cepillo lateral",
    "wheels jammed": "ruedas atascadas", "wheels suspended": "ruedas en el aire", "bumper stuck": "parachoques atascado", "robot trapped": "robot atrapado",
    "robot tilted": "robot inclinado", "lidar blocked": "láser bloqueado", "cliff sensor error": "error del sensor de desnivel", "no dustbin": "sin depósito de polvo",
    "low battery": "batería baja", "charging error": "error de carga", "battery error": "error de batería", "wall sensor dirty": "sensor de pared sucio",
    "fan error": "error del ventilador", "filter blocked": "filtro obstruido", "return to dock fail": "no pudo volver a la base", "nogo zone detected": "zona prohibida detectada",
    "invisible wall detected": "pared virtual detectada", "cannot cross carpet": "no puede cruzar la alfombra", "robot on carpet": "robot sobre alfombra",
    "internal error": "error interno", "optical flow sensor dirt": "sensor óptico sucio", "vertical bumper pressed": "parachoques superior pulsado", "dock": "base",
    "water empty": "sin agua", "waste water tank full": "depósito de agua sucia lleno", "duct blockage": "conducto obstruido", "dirty tank latch open": "cierre del depósito sucio abierto",
    "cleaning tank full or blocked": "depósito de limpieza lleno u obstruido", "maintenance brush jammed": "cepillo de mantenimiento atascado" },
  de: { "main brush jammed": "Hauptbürste blockiert", "side brush jammed": "Seitenbürste blockiert", "side brush error": "Fehler der Seitenbürste",
    "wheels jammed": "Räder blockiert", "wheels suspended": "Räder in der Luft", "bumper stuck": "Stoßstange klemmt", "robot trapped": "Roboter eingeklemmt",
    "robot tilted": "Roboter gekippt", "lidar blocked": "Laser blockiert", "cliff sensor error": "Fehler des Absturzsensors", "no dustbin": "kein Staubbehälter",
    "low battery": "Akku schwach", "charging error": "Ladefehler", "battery error": "Akkufehler", "wall sensor dirty": "Wandsensor verschmutzt",
    "fan error": "Lüfterfehler", "filter blocked": "Filter verstopft", "return to dock fail": "Rückkehr zur Station fehlgeschlagen", "nogo zone detected": "Sperrzone erkannt",
    "invisible wall detected": "virtuelle Wand erkannt", "cannot cross carpet": "kann Teppich nicht überqueren", "robot on carpet": "Roboter auf Teppich",
    "internal error": "interner Fehler", "optical flow sensor dirt": "optischer Sensor verschmutzt", "vertical bumper pressed": "obere Stoßstange gedrückt", "dock": "Station",
    "water empty": "Wasser leer", "waste water tank full": "Schmutzwassertank voll", "duct blockage": "Leitung verstopft", "dirty tank latch open": "Verschluss des Schmutzwassertanks offen",
    "cleaning tank full or blocked": "Reinigungstank voll oder verstopft", "maintenance brush jammed": "Wartungsbürste blockiert" },
};
const I18N_DAYS = { es: { mon: ["L", "lun"], tue: ["M", "mar"], wed: ["X", "mié"], thu: ["J", "jue"], fri: ["V", "vie"], sat: ["S", "sáb"], sun: ["D", "dom"] },
  de: { mon: ["M", "Mo"], tue: ["D", "Di"], wed: ["M", "Mi"], thu: ["D", "Do"], fri: ["F", "Fr"], sat: ["S", "Sa"], sun: ["S", "So"] } };
// pieces of text that are put together from parts: [pattern, Spanish, German]; $1, $2 are the parts
const I18N_PAT = [
  [/^Clean (\d+) rooms? in this order$/, "Limpiar $1 en este orden", "$1 in dieser Reihenfolge reinigen"],
  [/^(.+) map$/, "Mapa de $1", "Karte: $1"],
  [/^That's not a room\. Tap (.+) on the map$/, "Eso no es una habitación. Toca $1 en el mapa", "Das ist kein Raum. Tippe auf $1 in der Karte"],
  [/^Tap (.+) on the map$/, "Toca $1 en el mapa", "Tippe auf $1 in der Karte"],
  [/^Couldn't save that room: (.+)$/, "No se pudo guardar la habitación: $1", "Raum konnte nicht gespeichert werden: $1"],
  [/^Clean 1 room$/, "Limpiar 1 habitación", "1 Raum reinigen"], [/^Clean (\d+) rooms$/, "Limpiar $1 habitaciones", "$1 Räume reinigen"],
  [/^Clean 1 zone$/, "Limpiar 1 zona", "1 Zone reinigen"], [/^Clean (\d+) zones$/, "Limpiar $1 zonas", "$1 Zonen reinigen"],
  [/^Step (\d+)$/, "Paso $1", "Schritt $1"], [/^Live · (.+)$/, "En directo · $1", "Live · $1"],
  [/^Last run · today$/, "Última · hoy", "Zuletzt · heute"], [/^Last run · yday$/, "Última · ayer", "Zuletzt · gestern"], [/^Last run · (.+)$/, "Última · $1", "Zuletzt · $1"],
  [/^Drying, (.+) left$/, "Secando, quedan $1", "Trocknet, noch $1"],
  [/^That's (\d+), the most it takes$/, "Son $1, el máximo que admite", "Das sind $1, mehr geht nicht"],
  [/^Saved to the robot (.+)$/, "Guardado en el robot el $1", "Auf dem Roboter gespeichert am $1"],
  [/^Saved: (\d+) no-go zones?, (\d+) walls?\. Check the Roborock app map\.$/, "Guardado. Zonas prohibidas: $1, paredes: $2. Revisa el mapa en la app de Roborock.", "Gespeichert. Sperrzonen: $1, Wände: $2. Karte in der Roborock-App prüfen."],
  [/^Empty the bin: (\d+) runs since it was last emptied$/, "Vacía el depósito: $1 limpiezas desde que se vació", "Behälter leeren: $1 Reinigungen seit dem letzten Leeren"],
  [/^(\d+) runs? since the bin was emptied$/, "Limpiezas desde que se vació el depósito: $1", "Reinigungen seit dem Leeren: $1"],
  [/^Couldn't send that: (.+)$/, "No se pudo enviar: $1", "Senden fehlgeschlagen: $1"],
  [/^No map yet\. Let the robot finish a mapping run(.*)\.$/, "Aún no hay mapa. Deja que el robot termine un recorrido de mapeo$1.", "Noch keine Karte. Lass den Roboter eine Kartierungsfahrt beenden$1."],
  [/^Mopping needs the dock switched on, so it can wash the pads afterwards\. Yours has power (.+)\.$/, "Para fregar, la base tiene que estar encendida para lavar las mopas después. La tuya tiene corriente $1.", "Zum Wischen muss die Station eingeschaltet sein, damit sie die Mopps danach waschen kann. Deine hat Strom $1."],
];
function i18nLang(cfg, hass) {
  const l = String(cfg?.language || hass?.locale?.language || hass?.language || "en").toLowerCase().slice(0, 2);
  return I18N[l] ? l : "";
}
// translate one piece of the card's text (returns it unchanged when there's nothing to do)
function i18nText(t, l) {
  if (!l || !t) return t;
  const lead = t.match(/^\s*/)[0], tail = t.match(/\s*$/)[0], s = t.trim();
  if (!s) return t;
  const D = I18N[l], E = I18N_ERR[l], col = l === "es" ? 1 : 2;
  const one = x => {
    if (D[x] !== undefined) return D[x];
    const lo = x.toLowerCase();
    if (E[lo] !== undefined) return x[0] === x[0].toUpperCase() && x[0] !== x[0].toLowerCase() ? E[lo][0].toUpperCase() + E[lo].slice(1) : E[lo];
    const dot = x.match(/^(.+)\.$/); if (dot && E[dot[1].toLowerCase()] !== undefined) return one(dot[1]) + ".";
    const dk = x.match(/^Dock: (.+)\.$/); if (dk) return (l === "es" ? "Base: " : "Station: ") + one(dk[1]) + ".";
    for (const p of I18N_PAT) { const m = x.match(p[0]); if (m) return p[col].replace(/\$(\d)/g, (_, i) => m[+i] ?? ""); }
    // day lists like "Mon, Wed, Fri"
    if (/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)(, (Mon|Tue|Wed|Thu|Fri|Sat|Sun))*$/.test(x)) return x.split(", ").map(d => I18N_DAYS[l][d.toLowerCase()][1]).join(", ");
    // schedule step lines: "1. Hoover everywhere · Deep+ ×2 → 2. Mop Kitchen, Hall"
    if (/^\d+\. /.test(x) || /^(Hoover \+ mop|Hoover|Mop) /.test(x)) {
      const step = y => { const m = y.match(/^(\d+\. )?(Hoover \+ mop|Hoover|Mop) (everywhere|.+?)( · (.+?))?( ×\d+)?$/);
        return m ? `${m[1] || ""}${D[m[2]]} ${m[3] === "everywhere" ? D.everywhere : m[3]}${m[5] ? " · " + (D[m[5]] || m[5]) : ""}${m[6] || ""}` : y; };
      return x.split(" → ").map(step).join(" → ");
    }
    return null;
  };
  let r = one(s);
  if (r === null && /^· /.test(s)) { const inner = one(s.slice(2)); r = inner === null ? null : "· " + inner; }
  return r === null ? t : lead + r + tail;
}
// walk the card's text and the attributes people can see (button titles, box placeholders) and translate them
function i18nTree(root, l) {
  if (!l || !root) return;
  const days = I18N_DAYS[l];
  const visit = n => {
    if (n.nodeType === 3) {
      const v = n.nodeValue;
      // "Time" on the cleaning-time tile is a duration; in the schedule it's the time of day
      const w = v.trim() === "Time" && n.parentNode?.closest?.(".stat") ? (l === "es" ? "Tiempo" : "Dauer") : i18nText(v, l);
      if (w !== v) n.nodeValue = w; return;
    }
    if (n.nodeType !== 1 && n.nodeType !== 11) return;
    if (n.nodeType === 1) {
      const tag = n.tagName;
      if (tag === "STYLE" || tag === "SCRIPT" || tag === "svg" || tag === "SVG") return;
      for (const a of ["title", "placeholder", "aria-label", "alt"]) {
        const v = n.getAttribute(a); if (!v) continue;
        if (a === "title" && days[v]) { if (n.textContent.trim().length <= 1) n.textContent = days[v][0]; n.setAttribute("title", days[v][1]); continue; }
        const w = i18nText(v, l); if (w !== v) n.setAttribute(a, w);
      }
    }
    n.childNodes.forEach(visit);
  };
  visit(root);
}
const I18N_OBS = { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["title", "placeholder", "aria-label", "alt"] };

class RobotVacCard extends HTMLElement {
  constructor() { super(); this._config = {}; this._sel = new Set(); this._rooms = null; }
  setConfig(c) {
    const old = this._config && this._look(); this._config = { bin_every: 2, ...c };
    if (old && old !== this._look() && this._hass) this._render();
  }
  _wanted() { return String(this._config?.style || "").toLowerCase() || "clean"; }   // what the card's settings ask for
  _look() {   // the look picked with the switch wins, until the style: setting is changed
    const want = this._wanted(), p = this._picks?.[this._v], l = p && p.from === want && addOnLook("cartoon") ? p.pick : want;
    if (l === "clean") return "clean";
    if (addOnLook(l)) return l;
    if (!this._noLook) { this._noLook = true; setTimeout(() => { if (!addOnLook(l)) console.info(`Roborock Buddy: the "${l}" look needs its add-on file, so the clean look is shown.`); }, 5000); }
    return "clean";
  }
  _lookUI() {   // Settings tab: Clean | Cartoon (both built in)
    const r = this.shadowRoot, box = r.getElementById("lookbox"); if (!box) return;
    box.hidden = !addOnLook("cartoon"); if (box.hidden) return;
    if (!this._picks && !this._picksP) this._picksP = this._hass.callWS({ type: "frontend/get_user_data", key: LOOK_KEY })
      .then(x => { this._picks ||= x?.value || {}; this._render(); }).catch(() => { this._picks ||= {}; });
    const w = LOOK_WORDS[this._lang] || ["Look", "Cartoon", "Clean"], cur = this._look(), seg = r.getElementById("lookseg"), key = cur + "/" + w[0];
    if (seg.dataset.k === key) return;
    seg.dataset.k = key; box.querySelector(".lbl").textContent = w[0];
    seg.innerHTML = [["clean", w[2]], ["cartoon", w[1]]].map(([o, t]) => `<button data-o="${o}" class="${o === cur ? "on" : ""}" aria-pressed="${o === cur}" title="${t}"><span>${t}</span></button>`).join("");
    seg.querySelectorAll("button").forEach(b => b.onclick = () => this._pickLook(b.dataset.o));
  }
  _pickLook(look) {   // saved for this Home Assistant user and this robot, so it follows them to other screens
    if (!this._v || !this._hass) return;
    const v = this._v, want = this._wanted(), apply = all => { const n = { ...all }; if (look === want) delete n[v]; else n[v] = { pick: look, from: want }; return n; };
    const share = all => { this._picks = all; window.dispatchEvent(new CustomEvent("rbb-pick", { detail: all })); };   // every card on the page follows
    share(apply(this._picks || {})); this._render();
    this.dispatchEvent(new CustomEvent("rbb-look-picked", { bubbles: true, composed: true, detail: { look } }));
    return this._hass.callWS({ type: "frontend/get_user_data", key: LOOK_KEY })
      .then(x => { const all = apply(x?.value || {}); share(all); return this._hass.callWS({ type: "frontend/set_user_data", key: LOOK_KEY, value: all }); })
      .catch(x => { const e = this.shadowRoot?.getElementById("err"); if (e) e.textContent = `Couldn't save the look: ${x.message || x}`; });
  }
  _swapLook() {   // changing the look only swaps the styles and the picture, so rooms, map and picks stay
    const l = this._look(); if (!this._built || this._shownLook === l) return;
    this._shownLook = l; this.shadowRoot.querySelector("style").textContent = cardCss(l, CSS + SCHED_CSS); this.shadowRoot.getElementById("art").dataset.k = "";
  }
  connectedCallback() {
    this._onLook ??= () => this._hass && this._render(); this._onPick ??= e => { this._picks = e.detail; if (this._hass) this._render(); };
    window.addEventListener("rbb-look", this._onLook); window.addEventListener("rbb-pick", this._onPick);
  }
  disconnectedCallback() { window.removeEventListener("rbb-look", this._onLook); window.removeEventListener("rbb-pick", this._onPick); }
  // languages: translate the card's own text after it draws, and keep watching for anything it redraws
  _i18nWatch(r) {
    if (!this._mo) this._mo = new MutationObserver(recs => {
      if (!this._lang) return;
      this._mo.disconnect();
      for (const m of recs) { if (m.type === "childList") m.addedNodes.forEach(n => i18nTree(n, this._lang)); else i18nTree(m.target.nodeType === 3 ? m.target.parentNode : m.target, this._lang); }
      this._mo.observe(this.shadowRoot, I18N_OBS);
    });
    const l = i18nLang(this._config, this._hass); this._lang = l;
    this._mo.disconnect();
    if (l) { i18nTree(r, l); this._mo.observe(r, I18N_OBS); }
    this._i18nOn = !!l;
  }
  getCardSize() { return 10; }
  static getStubConfig() { return {}; }
  set hass(h) { this._hass = h; this._render(); }

  _vac() {
    const h = this._hass;
    if (this._config.entity) return h.states[this._config.entity] ? this._config.entity : null;
    if (this._config.find) return findVac(h, this._config.find);   // two robots: never fall back to the other one
    return Object.keys(h.entities || {}).find(e => e.startsWith("vacuum.") && h.entities[e].platform === "roborock")
      || Object.keys(h.states).find(e => e.startsWith("vacuum."));
  }
  // entities on the vacuum's device, matched by translation_key or entity_id ending
  // + the robot's dock, which Roborock adds as its own device ("<robot> Dock", same model + " Dock") with no link to the robot
  _devs() {
    const h = this._hass, id = h.entities?.[this._v]?.device_id, d = h.devices?.[id], ids = new Set([id]);
    const mine = d ? [d.name, d.name_by_user].filter(Boolean) : [];   // the original name too, so renaming the robot keeps its dock
    if (d) Object.entries(h.devices || {}).forEach(([k, x]) => {
      if (x.via_device_id === id || ([x.name, x.name_by_user].some(n => n && mine.some(m => n.startsWith(m + " "))) && (!d.model || String(x.model || "").startsWith(d.model)))) ids.add(k);
    });
    return ids;
  }
  // Q7 M5 family (B01 protocol, model roborock.vacuum.sc..): different room-clean command, no repeat, no dock status
  _isQ7() { const h = this._hass, d = h.devices?.[h.entities?.[this._v]?.device_id]; return /roborock\.vacuum\.sc\d/i.test(d?.model || ""); }
  _roomCmd(segs, repeat) {
    return this._isQ7() ? { command: "service.set_room_clean", params: { clean_type: 1, ctrl_value: 1, room_ids: segs } }   // python-roborock Q7 clean_segments
      : { command: "app_segment_clean", params: [{ segments: segs, repeat }] };
  }
  // which picture: dock: wash / empty / charger / none in the config, or worked out from the dock's own entities
  _dockKind() {
    const c = this._config.dock;
    if (["wash", "empty", "charger", "none"].includes(c)) return c;
    if (this._config.carry) return "none";   // carried to another floor: no dock there
    if (this._find("switch", /mop_washing/) || this._find("binary_sensor", /clean_water_box/)
      || this._find("sensor", /dock_error|mop_drying_remaining_time/) || this._find("select", /wash_towel_mode/)) return "wash";
    const seen = this._dockSeen?.[this._v];   // learned from what the robot did (some wash docks have no entities of their own)
    if (seen === "wash") return "wash";
    if (this._find("switch", /dust_emptying/) || this._find("select", /empty_mode|dust_collection_mode/)) return "empty";   // Q7: dust collection mode select
    return seen === "empty" ? "empty" : "charger";
  }
  // remember the dock from the status: washing / drying the mops means a wash dock, emptying the bin at least an auto-empty one
  _dockLearn(status) {
    if (!this._dockSeen) {
      if (!this._dockP) this._dockP = this._hass.callWS({ type: "frontend/get_user_data", key: DOCK_KEY })
        .then(x => { this._dockSeen = x?.value || {}; this._render(); }).catch(() => { this._dockSeen = {}; });
      return;
    }
    const kind = WASH_STATUS.test(status || "") ? "wash" : status === "emptying_the_bin" ? "empty" : null, had = this._dockSeen[this._v];
    if (!kind || had === kind || had === "wash") return;
    this._dockSeen = { ...this._dockSeen, [this._v]: kind };
    this._hass.callWS({ type: "frontend/get_user_data", key: DOCK_KEY })
      .then(x => this._hass.callWS({ type: "frontend/set_user_data", key: DOCK_KEY, value: { ...(x?.value || {}), [this._v]: kind } })).catch(() => {});
  }
  _find(dom, re) {
    const h = this._hass, devs = this._devs();
    return Object.values(h.entities || {}).find(x => devs.has(x.device_id) && x.entity_id.startsWith(dom + ".")
      && (re.test(x.translation_key || "") || re.test(x.entity_id)))?.entity_id;
  }
  _st(id) { const s = id && this._hass.states[id]; return s && !["unknown", "unavailable"].includes(s.state) ? s : null; }
  // Some robots (e.g. Saros 20) have no cleaning_mode select. Their "vacuum only" is mop intensity "off", so the card offers
  // Clean with: Vacuum / Vac + mop on that select instead. Returns its entity id, or null when cleaning_mode exists or "off" isn't offered.
  _waterMode() {
    if (this._find("select", /cleaning_mode/)) return null;
    const id = this._find("select", /mop_intensity/), s = id && this._hass.states[id];
    return s && (s.attributes.options || []).includes("off") ? id : null;
  }
  // the mop water to go back to for Vac + mop: the last one used on this robot, else medium, else the first real option
  _lastWater(id) {
    const s = this._hass.states[id], opts = (s?.attributes.options || []).filter(o => !HIDE.has(o));
    let w = null; try { w = localStorage.getItem("rbb-water-" + id); } catch (e) {}
    return opts.includes(w) ? w : opts.includes("medium") ? "medium" : opts[0];
  }
  async _setMode(mode) {
    const cm = this._find("select", /cleaning_mode/);
    if (cm) { if (this._hass.states[cm]?.state !== mode) return this._call("select", "select_option", { option: mode }, { entity_id: cm }); return true; }
    const wm = this._waterMode(); if (!wm) return true;
    const now = this._hass.states[wm]?.state;
    const want = mode === "vacuum" ? (now === "off" ? null : "off") : (now !== "off" && this._st(wm) ? null : this._lastWater(wm));
    return want ? this._call("select", "select_option", { option: want }, { entity_id: wm }) : true;
  }
  // a time left as "2 h 58 min" / "45 min" (Home Assistant shows a seconds sensor as "10,680.00 s")
  _dur(id) {
    const s = this._st(id); if (!s) return "–";
    const v = Number(s.state), u = (s.attributes.unit_of_measurement || "s").toLowerCase();
    const sec = u === "min" ? v * 60 : u === "h" ? v * 3600 : u === "d" ? v * 86400 : u === "ms" ? v / 1000 : v;
    if (!isFinite(sec)) return this._fmt(id);
    const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
    return h ? `${h} h ${String(m).padStart(2, "0")} min` : m ? `${m} min` : "< 1 min";
  }
  _fmt(id) { const s = this._st(id); return s ? (this._hass.formatEntityState?.(s) ?? `${s.state} ${s.attributes.unit_of_measurement || ""}`) : "–"; }

  _build() {
    const r = this.shadowRoot || this.attachShadow({ mode: "open" });
    this._i18nWatch(r);
    const C = 2 * Math.PI * 24;
    r.innerHTML = `<style>${cardCss(this._look(), CSS + SCHED_CSS)}</style><ha-card id="card">
      <div class="head">
        <div class="title"><div class="name" id="name"></div><div class="status"><i class="dot"></i><b id="st"></b><span id="sub"></span></div></div>
        <div class="ring" title="Battery"><svg viewBox="0 0 58 58"><circle class="bg" cx="29" cy="29" r="24"/><circle class="fg" id="batring" cx="29" cy="29" r="24"
          stroke-dasharray="${C}" stroke-dashoffset="${C}"/></svg><b id="bat">–</b><ha-icon id="chg" icon="mdi:lightning-bolt" hidden></ha-icon></div>
      </div>
      <div class="prog" id="prog" hidden><i id="progbar"></i></div>
      <div class="alert" id="alert" hidden><ha-icon icon="mdi:alert-circle"></ha-icon><span id="alertT"></span></div>
      <div class="body">
        <div class="panel"><div class="scene" id="scene"><div class="sceneart"><button class="nametag" id="nameBtn" title="Name your robot"><ha-icon icon="mdi:robot-vacuum"></ha-icon><span id="robotName"></span><ha-icon class="pen" icon="mdi:pencil"></ha-icon></button><div id="art"></div></div>
          <div class="sceneinfo"><div id="dockbox" hidden><div class="lbl">Dock</div><div class="chips" id="dock2"></div></div><div class="lbl">Care</div><div class="life" id="life"></div></div></div>
          <div class="lbl">Rooms</div><div class="rooms" id="rooms"><span class="setup">Loading rooms…</span></div>
          <div class="gorow"><button class="go" id="clean" disabled><ha-icon icon="mdi:gesture-tap"></ha-icon><span id="cleanT">Pick rooms to clean</span></button><button class="zbtn" id="zoneBtn" hidden title="Draw boxes on the map and clean just those"><ha-icon icon="mdi:selection-drag"></ha-icon><span>Zone</span></button></div>
          <div class="map" id="map">${this._noMap()}</div></div>
        <div class="ctrls">
          <div class="acts">
            <button class="main" id="start"><ha-icon id="startI" icon="mdi:play"></ha-icon><span id="startT">Clean all</span></button>
            <button id="dock"><ha-icon icon="mdi:home-import-outline"></ha-icon>Dock</button>
            <button id="find"><ha-icon icon="mdi:map-marker-radius-outline"></ha-icon>Find</button>
          </div>
          <div class="stats">
            <div class="stat"><ha-icon icon="mdi:texture-box"></ha-icon><div><span>Area</span><b id="area">–</b></div></div>
            <div class="stat"><ha-icon icon="mdi:timer-outline"></ha-icon><div><span>Time</span><b id="time">–</b></div></div>
            <div class="stat"><ha-icon icon="mdi:history"></ha-icon><div><span id="lastL">Last run</span><b id="last">–</b></div></div>
          </div>
          <div id="mopbox" hidden><div class="lbl">Clean with</div><div class="seg" id="mopc"></div></div>
          <div class="lbl">Suction</div><div class="seg" id="fan"></div>
          <div id="mopbox2" hidden><div class="lbl">Mop water</div><div class="seg" id="mopi"></div></div>
          <div id="routebox" hidden><div class="lbl">Cleaning pattern<small id="routeN"></small></div><div class="seg" id="mopm"></div></div>
          <div id="lookbox" hidden><div class="lbl">Look</div><div class="seg" id="lookseg"></div></div>
          <div id="schedwrap" hidden><div class="lbl">Schedule</div><div id="schedbox"></div></div>
          <div class="bin" id="bin" hidden><ha-icon icon="mdi:delete-outline"></ha-icon><span id="binT"></span><button id="emptied">Emptied</button></div>
          <div class="err" id="err"></div>
        </div>
      </div></ha-card>`;
    if (this._config.split !== false) {   // status + battery at the top of the right-hand column
      const card = r.getElementById("card"), head = r.querySelector(".head"), ctr = r.querySelector(".ctrls");
      card.classList.add("split"); head.classList.add("inside"); ctr.prepend(head);
      const bot = document.createElement("div"); bot.className = "bottomacts"; bot.append(r.querySelector(".acts"), r.querySelector(".stats")); ctr.append(bot);
    }
    if (this._config.map_popup !== false) {   // rooms, zones, walls and the map open in a pop-up over the card
      const card = r.getElementById("card"), panel = r.querySelector(".panel"), rooms = r.getElementById("rooms");
      card.classList.add("mpop");
      const ov = document.createElement("div"); ov.className = "mov"; ov.id = "mov"; ov.hidden = true;
      ov.innerHTML = `<div class="movhead"><ha-icon icon="mdi:map-outline"></ha-icon><b id="movT">Map</b><button class="movx" id="movX" title="Close"><ha-icon icon="mdi:close"></ha-icon></button></div>
        <div class="movbody"><div class="movmap"></div><div class="movside"></div></div>`;
      ov.querySelector(".movmap").append(r.getElementById("map"));
      ov.querySelector(".movside").append(rooms.previousElementSibling, rooms, r.querySelector(".gorow"));
      if (this._config.no_go !== false) {
        const side = ov.querySelector(".movside"), tb = document.createElement("div"); tb.className = "mtools"; tb.id = "mtools";
        tb.innerHTML = [["rooms", "mdi:floor-plan", "Rooms"], ["zone", "mdi:selection-drag", "Zone"], ["wall", "mdi:wall", "Wall"], ["nogo", "mdi:cancel", "No-go"]]
          .map(([k, i, n]) => `<button data-t="${k}"${k === "rooms" ? ' class="on"' : ""}><ha-icon icon="${i}"></ha-icon>${n}</button>`).join("");
        side.prepend(tb);
        const rp = document.createElement("div"); rp.className = "rulesp"; rp.id = "rulesp"; rp.hidden = true;
        rp.innerHTML = `<div class="help" id="rhelp"></div>
          <div class="rcount"><span>No-go zones<b id="rnNogo">0 / ${RULES_MAX}</b></span><span>Walls<b id="rnWall">0 / ${RULES_MAX}</b></span></div>
          <div class="rwarn">Saving replaces <b>all</b> walls and no-go zones on this robot, including any drawn in the Roborock app.</div>
          <button class="rsave" id="rsave" disabled><ha-icon icon="mdi:content-save"></ha-icon><span>Save to robot</span></button>
          <div class="rstate" id="rstate"></div>`;
        side.append(rp);
        tb.onclick = e => { const b = e.target.closest("button"); if (b) this._tool(b.dataset.t); };
        rp.querySelector("#rsave").onclick = () => this._rulesSave();
      }
      const help = document.createElement("div"); help.className = "maphelp";
      help.textContent = "Tap rooms in the order you want them cleaned (1, 2, 3\u2026), then Clean. Tap a room again to take it out.";
      ov.querySelector(".movside").append(help);
      card.append(ov);
      const lb = document.createElement("button"); lb.className = "maplaunch"; lb.id = "mapL";
      lb.innerHTML = `<ha-icon icon="mdi:floor-plan"></ha-icon><span><b>Map, rooms &amp; zones</b><small id="mapLT">Pick rooms or draw zones to clean</small></span><ha-icon class="chev" icon="mdi:chevron-right"></ha-icon>`;
      panel.append(lb);
      const st = r.querySelector(".stats"); if (st) panel.append(st);
      if (this._config.acts_top !== false) { const ac = r.querySelector(".acts"), hd = r.querySelector(".ctrls > .head"); if (ac && hd) hd.after(ac); }
      lb.onclick = () => { ov.hidden = false; if (card.getBoundingClientRect().height > window.innerHeight) card.scrollIntoView({ block: "start" }); r.getElementById("movT").textContent = `${r.getElementById("name").textContent || "Vacuum"} map`; this._zoneDraw?.(); this._mapUI?.(); };
      r.getElementById("movX").onclick = () => this._movClose();
    }
    const vac = s => () => this._call("vacuum", s, {}, { entity_id: this._v });
    r.getElementById("start").onclick = async () => {   // one button - Clean all / Pause / Resume
      const st = this._hass.states[this._v]?.state;
      if (st === "cleaning") return vac("pause")();
      if (st === "paused") return vac("start")();
      if (!(await this._prep())) return;   // map/carry/mode first; with skip: "Clean all" = every room except the skipped ones
      const skip = (this._config.skip || []).map(String);
      if (skip.length && this._rooms?.length) this._call("vacuum", "send_command", this._roomCmd(this._rooms.map(([id]) => id).filter(id => !skip.includes(id)).map(Number), 1), { entity_id: this._v });
      else vac("start")();
    };
    r.getElementById("dock").onclick = vac("return_to_base");
    r.getElementById("nameBtn").onclick = () => this._nameOpen();
    const mp = r.getElementById("map");
    mp.addEventListener("click", e => this._mapTap(e));
    mp.addEventListener("pointerdown", e => this._zoneDown(e)); mp.addEventListener("pointermove", e => this._zoneMove(e));
    ["pointerup", "pointercancel"].forEach(t => mp.addEventListener(t, e => this._zoneUp(e)));
    mp.addEventListener("pointerdown", e => this._rulesDown(e)); mp.addEventListener("pointermove", e => this._rulesMove(e));
    ["pointerup", "pointercancel"].forEach(t => mp.addEventListener(t, e => this._rulesUp(e)));
    // tool bar Rooms / Zone / Wall / No-go (no_go: false hides Wall + No-go and keeps the plain Zone button). Walls and no-go zones
    // are saved on the robot (save_map) and use the same map line-up as Zone; the bar only shows where zones work.
    if (this._config.no_go !== false && this._config.map_popup === false) {   // without the pop-up the tool bar sits above the rooms
      const rooms = r.getElementById("rooms"), tb = document.createElement("div"); tb.className = "mtools"; tb.id = "mtools"; tb.hidden = true;
      tb.innerHTML = [["rooms", "mdi:floor-plan", "Rooms"], ["zone", "mdi:selection-drag", "Zone"], ["wall", "mdi:wall", "Wall"], ["nogo", "mdi:cancel", "No-go"]]
        .map(([k, i, n]) => `<button data-t="${k}"${k === "rooms" ? ' class="on"' : ""}><ha-icon icon="${i}"></ha-icon>${n}</button>`).join("");
      rooms.previousElementSibling.before(tb);
      const rp = document.createElement("div"); rp.className = "rulesp"; rp.id = "rulesp"; rp.hidden = true;
      rp.innerHTML = `<div class="help" id="rhelp"></div>
        <div class="rcount"><span>No-go zones<b id="rnNogo">0 / ${RULES_MAX}</b></span><span>Walls<b id="rnWall">0 / ${RULES_MAX}</b></span></div>
        <div class="rwarn">Saving replaces <b>all</b> walls and no-go zones on this robot, including any drawn in the Roborock app.</div>
        <button class="rsave" id="rsave" disabled><ha-icon icon="mdi:content-save"></ha-icon><span>Save to robot</span></button>
        <div class="rstate" id="rstate"></div>`;
      r.querySelector(".gorow").after(rp);
      tb.onclick = e => { const b = e.target.closest("button"); if (b) this._tool(b.dataset.t); };
      rp.querySelector("#rsave").onclick = () => this._rulesSave();
    }
    if (window.ResizeObserver) new ResizeObserver(() => { this._zoneDraw(); this._rulesDraw(); }).observe(mp);
    r.getElementById("zoneBtn").onclick = () => this._zoneMode(!this._zoning);
    r.getElementById("find").onclick = vac("locate");
    r.getElementById("clean").onclick = async () => {
      if (this._zoning) return this._zoneClean();
      const segs = [...this._sel].map(Number);
      if (!(await this._prep())) return;
      this._call("vacuum", "send_command", this._roomCmd(segs, 1), { entity_id: this._v })
        .then(ok => { if (ok) { this._sel.clear(); this._drawRooms(); this._movClose(); } });
    };
    r.getElementById("emptied").onclick = () => {
      const n = Number(this._st(this._countId)?.state);
      if (this._config.bin_helper && !isNaN(n)) this._call("input_number", "set_value", { value: n }, { entity_id: this._config.bin_helper });
    };
    this._built = true;
  }

  async _call(dom, svc, data, target) {
    const e = this.shadowRoot.getElementById("err"); e.textContent = "";
    try { await this._hass.callService(dom, svc, data, target); return true; }
    catch (x) { e.textContent = `Couldn't send that: ${x.message || x}`; return false; }
  }

  // one robot, two floors. config map: "Map 1" pins this card to a map (rooms + image) and loads that map before
  // cleaning (room ids are reused across maps); carry: true = refuse while docked (it has to be carried there);
  // mode: "vacuum" = set cleaning_mode first (e.g. no dock on that floor to wash the mops)
  // 1.2.2: which floor's map to show: the one the card is pinned to, or the one the robot has loaded. Home Assistant calls each map picture
  // by its floor's name ("Dusty Upstairs", image.dusty_upstairs), or "Map 1" when it has none; the selected map uses the same names.
  _floor() {
    const cur = this._st(this._find("select", /selected_map/))?.state;
    if (cur) this._floorCur = { v: this._v, cur };   // the select goes unavailable for a moment while a map loads: keep the last one
    return this._config.map || (this._floorCur?.v === this._v ? this._floorCur.cur : "") || "";
  }
  _mapPick(imgs) {
    if (imgs.length < 2) return imgs[0];
    const h = this._hass, dv = h.devices?.[h.entities[this._v]?.device_id], dn = [dv?.name_by_user, dv?.name].filter(Boolean);
    const plain = x => String(x || "").replace(/\u00df/g, "ss").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_|_$/g, "");
    const fn = x => h.states[x.entity_id]?.attributes.friendly_name || "", only = l => (l.length === 1 ? l[0] : null);
    const by = w => imgs.find(x => x.name === w || fn(x) === w || dn.some(d => fn(x) === `${d} ${w}`))
      || only(imgs.filter(x => fn(x).endsWith(` ${w}`))) || (plain(w) && only(imgs.filter(x => x.entity_id.endsWith(`_${plain(w)}`))));
    const want = this._floor(), N = this._mapN(), info = this._mapInfo?.key === this._floorKey() ? this._mapInfo : null;
    return (want && by(want)) || (info?.name && by(info.name))
      || [N, info?.flag].filter(n => n !== null && n !== undefined).map(n => imgs.find(x => x.entity_id.endsWith(`_map_${n}`))).find(Boolean) || imgs[0];
  }
  _floorKey() { return `${this._v}|${this._floor()}`; }
  // the robot has another floor loaded: its room numbers and coordinates mean something else there, so nothing picked or drawn is carried over
  _floorChanged() {
    this._sel.clear(); this._linkRoom = null; this._linkMsg = ""; this._linkSkip?.clear();
    if (this._zoning || this._rules) this._tool("rooms");
    this._rlist = null; this._rdirty = false; this._anchor = null;
    if (this._rooms) this._drawRooms();
    this.shadowRoot.getElementById("rooms").innerHTML = ""; this._rooms = null;
  }
  _mapN() { const m = String(this._config.map || "").match(/\d+/); return m ? Number(m[0]) : null; }
  async _prep() {
    const c = this._config, e = this.shadowRoot.getElementById("err");
    if (c.carry && this._hass.states[this._v]?.state === "docked") { e.textContent = "It's on the dock. Carry it up first, then press again."; return false; }
    if (c.mode) await this._setMode(c.mode);
    if (c.map) {
      const sel = this._find("select", /selected_map/);
      if (sel && this._st(sel)?.state !== c.map) {
        if (!(await this._call("select", "select_option", { option: c.map }, { entity_id: sel }))) return false;
        e.textContent = `Loading ${c.map}…`; await new Promise(res => setTimeout(res, 15000)); e.textContent = "";
      }
    }
    return true;
  }

  // room names + segment ids from roborock.get_maps (a service that returns data)
  async _loadRooms() {
    if (this._roomsLoading) return; this._roomsLoading = true; this._roomsErr = "";
    const key = this._roomsFloor = this._floorKey(), want = this._floor();
    try {
      const res = await this._hass.callWS({ type: "call_service", domain: "roborock", service: "get_maps",
        target: { entity_id: this._v }, return_response: true });
      const maps = res?.response?.[this._v]?.maps || [];
      const N = this._mapN();   // get_maps names can be "", so match "Map N" by flag (= map number)
      const m = maps.find(x => x.name && x.name === want) || (N !== null ? (maps.find(x => x.flag === N) || maps[N])
        : (maps.find(x => `Map ${x.flag}` === want) || maps[0]));
      this._mapInfo = m ? { key, name: m.name || "", flag: m.flag } : null;
      const rooms = m?.rooms || {};
      this._rooms = Array.isArray(rooms) ? rooms.map(x => [String(x.id ?? x.segment_id), x.name]) : Object.entries(rooms);
      const skip = (this._config.skip || []).map(String);   // skip: [19] hides rooms (e.g. a bathroom that may be wet)
      this._rooms = this._rooms.filter(([id]) => !skip.includes(id));
    } catch (x) { this._rooms = []; this._roomsErr = x.message || String(x); }
    this._roomsLoading = false;
    if (this._roomsFloor !== this._floorKey()) { this._render(); return; }   // it changed floor while these were loading
    this._drawRooms();
  }
  _movClose() { const ov = this.shadowRoot?.getElementById("mov"); if (ov) ov.hidden = true; if (this._rules || this._zoning) this._tool("rooms"); }
  _drawRooms() {
    const r = this.shadowRoot, box = r.getElementById("rooms"), go = r.getElementById("clean");
    if (!this._rooms) return;
    if (!this._rooms.length) {
      box.innerHTML = `<span class="setup">${this._roomsErr ? "Couldn't load rooms." : "No rooms yet. Name them in the Roborock app."}</span>`;
    } else {
      // v35 (user): cleaning order = the order rooms are tapped (this._sel is a Set, so it keeps that order and it's sent as is); shown as 1, 2, 3
      const order = [...this._sel];
      box.innerHTML = this._rooms.map(([id, n]) => `<button data-id="${esc(id)}" class="${this._sel.has(id) ? "on" : ""}">${this._sel.has(id) ? `<span class="ord">${order.indexOf(id) + 1}</span>` : `<ha-icon icon="${roomIcon(n)}"></ha-icon>`}${esc(n)}</button>`).join("");
      box.querySelectorAll("button").forEach(b => b.onclick = () => {
        if (this._zoning) { this._zoning = false; this._zones = []; this._draft = null; }
        this._sel.has(b.dataset.id) ? this._sel.delete(b.dataset.id) : this._sel.add(b.dataset.id); this._linkRoom = null; this._drawRooms();
      });
    }
    const n = this._sel.size;
    if (!this._zoning) {
      go.disabled = !n; r.getElementById("cleanT").textContent = n ? `Clean ${n} room${n > 1 ? "s in this order" : ""}` : "Pick rooms to clean";
      go.querySelector("ha-icon").setAttribute("icon", n ? "mdi:play-circle" : "mdi:gesture-tap");
    }
    const lt = r.getElementById("mapLT");
    if (lt) lt.textContent = n ? [...this._sel].map((id, i) => `${i + 1} ${this._roomName2(id)}`).join(" \u2192 ") : "Pick rooms or draw zones to clean";
    this._mapUI();
  }

  // 11-04 v19: selected rooms stay bright on the map, the rest fade. HA only gives room names + ids, not where they are, so the
  // first time a room is picked you tap it on the map and the card remembers its colour (HA user data, so it follows the login).
  _linksLoad() {
    if (this._linksP) return this._linksP;
    return this._linksP = this._hass.callWS({ type: "frontend/get_user_data", key: MAP_LINK_KEY })
      .then(x => { this._links = x?.value || {}; }).catch(() => { this._links = {}; }).then(() => this._mapUI());
  }
  _roomName2(id) { return (this._rooms || []).find(([x]) => x === id)?.[1] || ""; }
  _linkOf(id) {
    const k = this._links?.[this._v]?.[id];
    if (!k || k.n !== this._roomName2(id) || !this._mapColours) return null;   // renamed room, or a new map: ask again
    return this._mapColours.has(pack(k.c)) || this._mapColours.has(pack(lighter(k.c))) ? k.c : null;
  }
  _mapUI() {
    const r = this.shadowRoot, box = r.getElementById("map"), hint = r.getElementById("maphint");
    if (!hint) return;
    if (!this._mapCv) { hint.hidden = true; box.classList.remove("linking"); return; }
    if (this._zoning) { box.classList.remove("linking"); this._paintMap(); this._zoneUI(); return; }
    if (this._rules) { hint.hidden = true; box.classList.remove("linking"); this._rulesDraw(); return; }
    if (!this._links) { this._linksLoad(); return; }
    this._linkSkip = this._linkSkip || new Set();
    if (this._linkRoom && !this._sel.has(this._linkRoom)) this._linkRoom = null;
    if (!this._linkRoom) this._linkRoom = [...this._sel].reverse().find(id => !this._linkOf(id) && !this._linkSkip.has(id)) || null;
    box.classList.toggle("linking", !!this._linkRoom);
    const show = (cls, html) => { hint.className = cls; hint.innerHTML = html; hint.hidden = false; };
    if (this._linkRoom) {
      show("hint", `<span>${esc(this._linkMsg || "Tap")} ${esc(this._roomName2(this._linkRoom))} on the map</span><button id="linkno">Not now</button>`);
      hint.querySelector("#linkno").onclick = e => { e.stopPropagation(); this._linkSkip.add(this._linkRoom); this._linkRoom = null; this._linkMsg = ""; this._mapUI(); };
    } else if ([...this._sel].some(id => this._linkOf(id))) {
      show("hint quiet", `<button id="linkfix">Wrong room?</button>`);
      hint.querySelector("#linkfix").onclick = e => { e.stopPropagation(); this._linkRoom = [...this._sel].reverse().find(id => this._linkOf(id)); this._linkSkip.delete(this._linkRoom); this._mapUI(); };
    } else hint.hidden = true;
    this._paintMap();
  }
  _mapTap(e) {
    if (this._zoning || this._rules) return;
    const id = this._linkRoom, cv = this._mapCv, img = this.shadowRoot.querySelector("#map img");
    if (!id || !cv || !img) return;
    const b = img.getBoundingClientRect(), z = Math.min(b.width / cv.width, b.height / cv.height);
    const x = Math.floor((e.clientX - b.left - (b.width - cv.width * z) / 2) / z), y = Math.floor((e.clientY - b.top - (b.height - cv.height * z) / 2) / z);
    const c = this._roomColourAt(x, y);
    if (!c) { this._linkMsg = "That's not a room. Tap"; this._mapUI(); return; }
    const all = { ...(this._links[this._v] || {}) };
    Object.keys(all).forEach(k => { if (pack(all[k].c) === pack(c)) delete all[k]; });   // one colour, one room: a corrected tap wins
    all[id] = { n: this._roomName2(id), c };
    this._links = { ...this._links, [this._v]: all };
    this._linkRoom = null; this._linkMsg = "";
    this._hass.callWS({ type: "frontend/set_user_data", key: MAP_LINK_KEY, value: this._links }).catch(x => { this.shadowRoot.getElementById("err").textContent = `Couldn't save that room: ${x.message || x}`; });
    this._mapUI();
  }
  // the room colour under a tap: skips walls, drawn paths and the checker shading HA lays over rooms
  _roomColourAt(x, y) {
    const { data: d, width: w, height: h } = this._mapData;
    const roomy = i => { const R = d[i], G = d[i + 1], B = d[i + 2]; return d[i + 3] > 200 && !keepOnFade(R, G, B) && !MAP_OVERLAY.has(pack([R, G, B])); };
    const counts = new Map();
    for (let v = Math.max(0, y - 10); v <= Math.min(h - 1, y + 10); v++) for (let u = Math.max(0, x - 10); u <= Math.min(w - 1, x + 10); u++) {
      const i = (v * w + u) * 4; if (roomy(i)) { const k = pack([d[i], d[i + 1], d[i + 2]]); counts.set(k, (counts.get(k) || 0) + 1); }
    }
    if (!counts.size) return null;
    let k = 0, i0 = x >= 0 && y >= 0 && x < w && y < h ? (y * w + x) * 4 : -1;
    if (i0 >= 0 && roomy(i0)) k = pack([d[i0], d[i0 + 1], d[i0 + 2]]);
    else { let top = 0; counts.forEach((n, c) => { if (n > top) { top = n; k = c; } }); }
    for (const c of counts.keys()) if (c !== k && pack(lighter(unpack(c))) === k) { k = c; break; }   // tapped the light half of a checker: use the room's real colour
    return unpack(k);
  }
  _paintMap() {
    const img = this.shadowRoot.querySelector("#map img"), src = this._mapData;
    if (!img || !src) return;
    const want = new Set();
    this._sel.forEach(id => { const c = this._linkOf(id); if (c) { want.add(pack(c)); want.add(pack(lighter(c))); } });
    const key = [this._mapBase.length, ...want].join();
    if (this._paintKey === key) return;
    this._paintKey = key;
    if (!want.size) { img.src = this._mapBase; return; }
    const { data: d, width: w, height: h } = src, m = new Uint8Array(w * h);
    for (let p = 0, i = 0; p < m.length; p++, i += 4) if (d[i + 3] > 200 && want.has(pack([d[i], d[i + 1], d[i + 2]]))) m[p] = 1;
    const shut = closeMask(m, w, h, 6), out = new Uint8ClampedArray(d);   // closing fills the checker shading and path lines inside a room
    for (let p = 0, i = 0; p < m.length; p++, i += 4) if (d[i + 3] > 24 && !shut[p] && !keepOnFade(d[i], d[i + 1], d[i + 2])) out[i + 3] = d[i + 3] * 0.18;
    const c = document.createElement("canvas"); c.width = w; c.height = h; c.getContext("2d").putImageData(new ImageData(out, w, h), 0, 0);
    img.src = c.toDataURL("image/png");
  }

  // ---- zone cleaning: drag boxes on the map, sent as app_zoned_clean in the robot's own millimetres ----
  // zones: false hides it. Not on the Q7 family (no zone command in Home Assistant), or when the map's pixels can't be read.
  // ---- walls + no-go zones (tool bar). Kept in mm (robot coordinates) so they survive map picture changes. ----
  _tool(t) {
    const r = this.shadowRoot;
    if (t !== "zone" && this._zoning) this._zoneMode(false);
    this._rules = t === "wall" || t === "nogo" ? t : null; this._rdraft = null;
    if (t === "zone" && !this._zoning) this._zoneMode(true);
    r.querySelectorAll("#mtools button").forEach(b => b.classList.toggle("on", b.dataset.t === t));
    const rp = r.getElementById("rulesp"), rules = !!this._rules;
    if (rp) rp.hidden = !rules;
    [r.getElementById("rooms"), r.getElementById("rooms")?.previousElementSibling, r.querySelector(".gorow"), r.querySelector(".maphelp")].forEach(x => { if (x) x.hidden = rules; });
    r.getElementById("map")?.classList.toggle("ruling", rules);
    if (rules) {
      this._sel.clear(); if (this._rooms) this._drawRooms();
      r.getElementById("maphint")?.setAttribute("hidden", "");
      r.getElementById("rhelp").textContent = t === "wall" ? "Tap the map for a 1 m wall, or drag to draw one. Drag a line to move it, drag a white dot to stretch or turn it, \u00d7 removes it."
        : "Tap the map for a 1 m box, or drag to draw one. Drag a box to move it, drag a white corner to resize it, \u00d7 removes it.";
      this._rulesLoad();
    }
    this._rulesDraw();
  }
  _noMap() { return `<span class="none">No map yet. Let the robot finish a mapping run${this._config.where ? " " + esc(this._config.where) : ""}.</span>`; }
  // walls and no-go zones are kept per floor: "map" is the first one, as it was before 1.2.2
  _rulesKey() { return `${this._v}|${this._config.map || (this._mapFirst === false ? this._mapEnt : "map")}`; }
  async _rulesLoad() {
    const h = this._hass;
    if (!this._rulesAll) this._rulesAll = await h.callWS({ type: "frontend/get_user_data", key: RULES_KEY }).then(x => x?.value || {}).catch(() => ({}));
    if (!this._rlist) { const sv = this._rulesAll[this._rulesKey()]; this._rlist = { nogo: [...(sv?.nogo || [])], wall: [...(sv?.wall || [])] }; this._rdirty = false; }
    if (!this._anchor) await this._zoneAnchor();
    this._rulesState();
    this._rulesDraw();
  }
  _rulesState(msg, cls) {
    const r = this.shadowRoot, L = this._rlist || { nogo: [], wall: [] }, sv = (this._rulesAll || {})[this._rulesKey()];
    if (!r.getElementById("rsave")) return;
    r.getElementById("rnNogo").textContent = `${L.nogo.length} / ${RULES_MAX}`; r.getElementById("rnWall").textContent = `${L.wall.length} / ${RULES_MAX}`;
    r.getElementById("rsave").disabled = !this._rdirty || !this._anchor || this._rsaving;
    const st = r.getElementById("rstate");
    st.className = "rstate" + (cls ? " " + cls : "");
    st.textContent = msg || (!this._anchor ? "Can't line the map up with the robot yet. Let it sit still on the dock, then try again."
      : this._rdirty ? "Not saved yet" : sv?.saved ? `Saved to the robot ${new Date(sv.saved).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : "Nothing saved from here yet");
  }
  // mm <-> shown picture pixels (the inverse of _toOrig + the anchor)
  _mmToCv(xm, ym) {
    const a = this._anchor, c = this._crop; if (!a || !c) return null;
    const u = (xm - a.x) / a.mm - c.x0, v = (a.y - ym) / a.mm - c.y0;
    if (c.rot === 90) return [c.h - v, u]; if (c.rot === 180) return [c.w - u, c.h - v]; if (c.rot === 270) return [v, c.w - u];
    return [u, v];
  }
  _cvToMm(X, Y) { const a = this._anchor, [u, v] = this._toOrig(X, Y); return [Math.round(a.x + u * a.mm), Math.round(a.y - v * a.mm)]; }
  _rulesDown(e) {
    if (!this._rules || e.button > 0 || !this._anchor || e.target.closest?.("button, .xb, .hit")) return;
    const L = this._rlist; if (!L || L[this._rules].length >= RULES_MAX) { this._rulesState(`That's ${RULES_MAX}, the most it takes`, "bad"); return; }
    const p = this._cvPt(e); if (!p) return;
    this._rdraft = { x0: p[0], y0: p[1], x1: p[0], y1: p[1] };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (x) {}
    e.preventDefault(); this._rulesDraw();
  }
  _rulesMove(e) {
    const mv = this._rmove;
    if (mv) {   // dragging a box/wall (move) or one of its handles (resize / stretch)
      const p = this._cvPt(e); if (!p) return;
      const [xm, ym] = this._cvToMm(p[0], p[1]), dx = xm - mv.from[0], dy = ym - mv.from[1], o = mv.orig, it = this._rlist[mv.k][mv.i];
      if (Math.abs(dx) + Math.abs(dy) > 40) mv.moved = true;
      if (mv.part === "body") { it[0] = o[0] + dx; it[1] = o[1] + dy; it[2] = o[2] + dx; it[3] = o[3] + dy; }
      else if (mv.k === "wall") { const j = mv.part === "a" ? 0 : 2; it[j] = xm; it[j + 1] = ym; }
      else {   // box corner: that corner follows the finger, the opposite one stays put
        const fx = mv.part.includes("l") ? 2 : 0, fy = mv.part.includes("b") ? 3 : 1;   // fixed corner (mm; y up)
        const X = [o[fx], xm], Y = [o[fy], ym];
        if (Math.abs(X[1] - X[0]) >= 300 && Math.abs(Y[1] - Y[0]) >= 300) { it[0] = Math.min(...X); it[2] = Math.max(...X); it[1] = Math.min(...Y); it[3] = Math.max(...Y); }
      }
      this._rulesDraw(); return;
    }
    if (!this._rdraft) return; const p = this._cvPt(e); if (!p) return; this._rdraft.x1 = p[0]; this._rdraft.y1 = p[1]; this._rulesDraw();
  }
  _rulesUp() {
    if (this._rmove) {
      const mv = this._rmove; this._rmove = null;
      if (mv.moved) { this._rlist[mv.k][mv.i] = this._rlist[mv.k][mv.i].map(Math.round); this._rdirty = true; }
      this._rulesState(); this._rulesDraw(); return;
    }
    const d = this._rdraft; if (!d) return; this._rdraft = null;
    let [ax, ay] = this._cvToMm(d.x0, d.y0), [bx, by] = this._cvToMm(d.x1, d.y1);
    if (Math.hypot(bx - ax, by - ay) < 150) {   // a tap drops a 1 m box / 1 m wall centred on it, ready to move or resize
      if (this._rules === "wall") { ax -= 500; bx = ax + 1000; by = ay; } else { ax -= 500; ay -= 500; bx = ax + 1000; by = ay + 1000; }
    }
    if (this._rules === "wall") {
      if (Math.hypot(bx - ax, by - ay) >= 300) { this._rlist.wall.push([ax, ay, bx, by]); this._rdirty = true; }
    } else if (Math.abs(bx - ax) >= 300 && Math.abs(by - ay) >= 300) {
      this._rlist.nogo.push([Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)]); this._rdirty = true;
    }
    this._rulesState(); this._rulesDraw();
  }
  _rulesDraw() {
    const box = this.shadowRoot?.getElementById("map"); if (!box) return;
    box.querySelector("svg.rules")?.remove();
    const img = box.querySelector("img"), cv = this._mapCv;
    if (!this._rules || !img || !cv || !this._rlist || !this._anchor) return;
    // screen px -> the map box's own px (the Areas page can scale the whole card with a CSS transform)
    const b = img.getBoundingClientRect(), m = box.getBoundingClientRect(), sk = m.width / (box.offsetWidth || m.width), zs = Math.min(b.width / cv.width, b.height / cv.height);
    const z = zs / sk, ox = (b.left - m.left + (b.width - cv.width * zs) / 2) / sk, oy = (b.top - m.top + (b.height - cv.height * zs) / 2) / sk;
    const P = (xm, ym) => { const q = this._mmToCv(xm, ym); return q ? [ox + q[0] * z, oy + q[1] * z] : [0, 0]; };
    const D = ([x0, y0], [x1, y1]) => ({ x0, y0, x1, y1 });
    let svg = `<defs><pattern id="hatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="9" height="9" fill="#ff5a5a30"/><line x1="0" y1="0" x2="0" y2="9" stroke="#ff5a5a" stroke-width="3"/></pattern></defs>`;
    const act = k => this._rules === k ? 1 : .45;
    const ed = k => this._rules === k, X = (x, y, k, i) => `<g class="xb" data-k="${k}" data-i="${i}"><circle cx="${x}" cy="${y}" r="13" fill="#ff5a5a" stroke="#fff" stroke-width="1.5"/><text x="${x}" y="${y + 6}" text-anchor="middle" font-size="18" font-weight="800" fill="#fff">\u00d7</text></g>`;
    const H = (x, y, k, i, part, r = 11) => `<circle class="hd" data-k="${k}" data-i="${i}" data-p="${part}" cx="${x}" cy="${y}" r="${r}" fill="#fff" stroke="#ff5a5a" stroke-width="${r > 7 ? 3 : 2}"/>`;
    this._rlist.nogo.forEach(([x1, y1, x2, y2], i) => {
      const [ax, ay] = P(x1, y1), [bx, by] = P(x2, y2), L = Math.min(ax, bx), T = Math.min(ay, by), R = Math.max(ax, bx), B = Math.max(ay, by);
      // which mm corner sits at each screen corner (the map can be turned): pick by comparing screen positions
      const cn = [[x1, y1], [x2, y1], [x2, y2], [x1, y2]].map(([mx, my]) => { const [sx, sy] = P(mx, my); return { sx, sy, part: (mx === x1 ? "l" : "r") + (my === y1 ? "b" : "t") }; });
      svg += `<g opacity="${act("nogo")}"><rect${ed("nogo") ? ` class="mv" data-k="nogo" data-i="${i}" data-p="body"` : ""} x="${L}" y="${T}" width="${R - L}" height="${B - T}" rx="3" fill="url(#hatch)" stroke="#ff5a5a" stroke-width="2.5"/>`
        + (ed("nogo") ? (() => { const sz = Math.min(R - L, B - T), hr = Math.max(5, Math.min(11, sz / 6));   // small boxes get small handles, x lifted above
            return cn.map(c => H(c.sx, c.sy, "nogo", i, c.part, hr)).join("") + X((L + R) / 2, sz < 80 ? T - 20 : T, "nogo", i); })() : "") + `</g>`;
    });
    this._rlist.wall.forEach(([x1, y1, x2, y2], i) => {
      const [ax, ay] = P(x1, y1), [bx, by] = P(x2, y2);
      svg += `<g opacity="${act("wall")}"><line x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" stroke="#0b1a2e" stroke-opacity=".55" stroke-width="9" stroke-linecap="round"/>`
        + `<line x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" stroke="#ff5a5a" stroke-width="5" stroke-linecap="round"/>`
        + (ed("wall") ? `<line class="hit" data-k="wall" data-i="${i}" data-p="body" x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" stroke="transparent" stroke-width="26"/>`
          + H(ax, ay, "wall", i, "a") + H(bx, by, "wall", i, "b") + X((ax + bx) / 2 + 18, (ay + by) / 2 - 18, "wall", i) : "") + `</g>`;
    });
    const d = this._rdraft;
    if (d) {
      const [ax, ay] = [ox + d.x0 * z, oy + d.y0 * z], [bx, by] = [ox + d.x1 * z, oy + d.y1 * z];
      svg += this._rules === "wall" ? `<line x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" stroke="#ff5a5a" stroke-width="5" stroke-linecap="round" stroke-dasharray="9 6"/>`
        : `<rect x="${Math.min(ax, bx)}" y="${Math.min(ay, by)}" width="${Math.abs(bx - ax)}" height="${Math.abs(by - ay)}" rx="3" fill="url(#hatch)" stroke="#ff5a5a" stroke-width="2" stroke-dasharray="7 5"/>`;
    }
    box.insertAdjacentHTML("beforeend", `<svg class="rules">${svg}</svg>`);
    box.querySelectorAll("svg.rules .xb").forEach(el => el.addEventListener("pointerdown", ev => {
      ev.stopPropagation(); ev.preventDefault();
      this._rlist[el.dataset.k].splice(Number(el.dataset.i), 1); this._rdirty = true; this._rulesState(); this._rulesDraw();
    }));
    // drag a box / wall to move it, or a white handle to resize a box / move one end of a wall. The pointer is captured on the map
    // box because the SVG is redrawn on every move.
    box.querySelectorAll("svg.rules .mv, svg.rules .hit, svg.rules .hd").forEach(el => el.addEventListener("pointerdown", ev => {
      if (ev.button > 0) return; ev.stopPropagation(); ev.preventDefault();
      const p = this._cvPt(ev); if (!p) return;
      const k = el.dataset.k, i = Number(el.dataset.i);
      this._rmove = { k, i, part: el.dataset.p, from: this._cvToMm(p[0], p[1]), orig: [...this._rlist[k][i]], moved: false };
      try { box.setPointerCapture(ev.pointerId); } catch (x) {}
    }));
  }
  // save_map payload (as Valetudo sends it): [1, x1, y1, x2, y2] per wall, [0, four corners] per no-go zone; replaces the robot's whole list
  async _rulesSave() {
    const L = this._rlist, a = this._anchor; if (!L || !a) return;
    if (a.w !== this._imgW || a.h !== this._imgH) { this._rulesState("The map changed. Close and open the map, then try again.", "bad"); return; }
    const params = [...L.wall.map(w => [1, ...w]), ...L.nogo.map(([x1, y1, x2, y2]) => [0, x1, y1, x2, y1, x2, y2, x1, y2])];
    this._rsaving = true; this._rulesState("Saving\u2026");
    const ok = await this._call("vacuum", "send_command", { command: "save_map", params }, { entity_id: this._v });
    this._rsaving = false;
    if (!ok) { this._rulesState("The robot didn't take it. " + (this.shadowRoot.getElementById("err").textContent || ""), "bad"); return; }
    this._rulesAll = { ...this._rulesAll, [this._rulesKey()]: { nogo: L.nogo, wall: L.wall, saved: Date.now() } };
    await this._hass.callWS({ type: "frontend/set_user_data", key: RULES_KEY, value: this._rulesAll }).catch(() => {});
    this._rdirty = false; this._rulesState(`Saved: ${L.nogo.length} no-go zone${L.nogo.length === 1 ? "" : "s"}, ${L.wall.length} wall${L.wall.length === 1 ? "" : "s"}. Check the Roborock app map.`, "ok");
  }
  _zoneBtn() {
    const b = this.shadowRoot?.getElementById("zoneBtn"); if (!b) return;
    const off = this._config.zones === false || this._noZones || this._isQ7() || !this._mapCv;
    b.hidden = off; if (off && this._zoning) this._zoneMode(false);
    const mt = this.shadowRoot.getElementById("mtools"); if (mt) { b.hidden = true; mt.hidden = off; if (off && this._rules) this._tool("rooms"); }   // the tool bar has its own Zone
  }
  _zoneMode(on) {
    this._zoning = on; this._zones = []; this._draft = null; this._zoneMsg = "";
    if (on) { this._sel.clear(); this._linkRoom = null; this.shadowRoot.getElementById("err").textContent = ""; }
    this._zoneUI();   // outline, boxes and hint while on; clears them when off
    if (!on) this.shadowRoot.getElementById("maphint")?.setAttribute("hidden", "");
    if (this._rooms) this._drawRooms();   // button text back to rooms, room hint if one is due
    if (on) this._zoneAnchor();
    if (!this._rules) this.shadowRoot.querySelectorAll("#mtools button").forEach(b => b.classList.toggle("on", b.dataset.t === (on ? "zone" : "rooms")));
  }
  // line the map picture up with the robot: its disc on the picture + where it says it is. Only while it's standing still (the picture
  // lags up to 30 s while it moves) and on this card's map; otherwise use the last line-up saved for this map, if the picture is the same size.
  async _zoneAnchor() {
    const h = this._hass, st = h.states[this._v]?.state, key = `${this._v}|${this._mapEnt}`;
    if (!this._anchors) this._anchors = await h.callWS({ type: "frontend/get_user_data", key: ZONE_KEY }).then(x => x?.value || {}).catch(() => ({}));
    const still = !["cleaning", "returning"].includes(st);
    const onMap = !this._config.map || this._st(this._find("select", /selected_map/))?.state === this._config.map;
    this._anchor = null;
    if (still && onMap && this._robotPx) {
      try {
        const res = await h.callWS({ type: "call_service", domain: "roborock", service: "get_vacuum_current_position", target: { entity_id: this._v }, return_response: true });
        const p = res?.response?.[this._v], k = this._robotPx;
        if (p && isFinite(p.x) && isFinite(p.y)) {
          this._anchor = { x: p.x - k.x * k.mm, y: p.y + k.y * k.mm, mm: k.mm, w: this._imgW, h: this._imgH };
          this._anchors = { ...this._anchors, [key]: this._anchor };
          h.callWS({ type: "frontend/set_user_data", key: ZONE_KEY, value: this._anchors }).catch(() => {});
        }
      } catch (x) {
        if (/not.?supported/i.test(x?.message || x?.code || "")) {
          this._noZones = true; this._zoneBtn(); this.shadowRoot.getElementById("err").textContent = "This robot can't do zone cleaning from Home Assistant."; return;
        }
      }
    }
    if (!this._anchor) { const a = this._anchors[key]; if (a && a.w === this._imgW && a.h === this._imgH && a.mm === MAP_MM) this._anchor = a; }
    if (!this._zoning) return;
    if (!this._anchor) this._zoneMsg = !still ? "Wait till it stops, then press Zone again" : !onMap ? `Load ${this._config.map} first` : "Can't find the robot on the map";
    this._zoneUI();
  }
  _zoneUI() {
    const r = this.shadowRoot, go = r.getElementById("clean"), box = r.getElementById("map"), hint = r.getElementById("maphint"), n = (this._zones || []).length;
    r.getElementById("zoneBtn").classList.toggle("on", !!this._zoning);
    box.classList.toggle("zoning", !!this._zoning);
    if (!this._zoning) { this._zoneDraw(); return; }
    go.disabled = !n || !this._anchor;
    r.getElementById("cleanT").textContent = n ? `Clean ${n} zone${n > 1 ? "s" : ""}` : "Draw a box on the map";
    go.querySelector("ha-icon").setAttribute("icon", n ? "mdi:play-circle" : "mdi:selection-drag");
    if (hint) {
      const msg = this._zoneMsg || (n >= ZONE_MAX ? `That's ${ZONE_MAX}, the most it takes` : n ? "Drag another, or press Clean" : "Tap for a 1 m box, or drag one over the bit to clean");
      hint.className = "hint"; hint.hidden = false;
      hint.innerHTML = `<span>${esc(msg)}</span><button id="zoneno">Cancel</button>`;
      hint.querySelector("#zoneno").onclick = e => { e.stopPropagation(); this._zoneMode(false); };
    }
    this._zoneDraw();
  }
  // pointer on the map -> picture pixels (the trimmed, maybe turned picture the card shows), clamped to the picture
  _cvPt(e) {
    const cv = this._mapCv, img = this.shadowRoot.querySelector("#map img"); if (!cv || !img) return null;
    const b = img.getBoundingClientRect(), z = Math.min(b.width / cv.width, b.height / cv.height);
    const x = (e.clientX - b.left - (b.width - cv.width * z) / 2) / z, y = (e.clientY - b.top - (b.height - cv.height * z) / 2) / z;
    return [Math.max(0, Math.min(cv.width, x)), Math.max(0, Math.min(cv.height, y))];
  }
  // shown picture pixels -> Home Assistant's picture pixels (undo map_rotate, add the trimmed border back)
  _toOrig(X, Y) {
    const c = this._crop; let u = X, v = Y;
    if (c.rot === 90) { u = Y; v = c.h - X; } else if (c.rot === 180) { u = c.w - X; v = c.h - Y; } else if (c.rot === 270) { u = c.w - Y; v = X; }
    return [u + c.x0, v + c.y0];
  }
  _zoneDown(e) {
    if (!this._zoning || e.button > 0 || e.target.closest?.("button, b") || (this._zones || []).length >= ZONE_MAX) return;
    const p = this._cvPt(e); if (!p) return;
    this._draft = { x0: p[0], y0: p[1], x1: p[0], y1: p[1] };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (x) {}
    e.preventDefault(); this._zoneDraw();
  }
  _zoneMove(e) { if (!this._draft) return; const p = this._cvPt(e); if (!p) return; this._draft.x1 = p[0]; this._draft.y1 = p[1]; this._zoneDraw(); }
  _zoneUp() {
    const d = this._draft; if (!d) return; this._draft = null;
    const min = 300 / (this._anchor?.mm || this._robotPx?.mm || 12.5);   // at least 30 cm a side
    if (Math.abs(d.x1 - d.x0) + Math.abs(d.y1 - d.y0) < min / 2) {   // a tap drops a 1 m box centred on it
      const half = 500 / (this._anchor?.mm || this._robotPx?.mm || 12.5), cv = this._mapCv;
      const cx = Math.max(half, Math.min((cv?.width || 1e9) - half, d.x0)), cy = Math.max(half, Math.min((cv?.height || 1e9) - half, d.y0));
      d.x0 = cx - half; d.x1 = cx + half; d.y0 = cy - half; d.y1 = cy + half;
    }
    if (Math.abs(d.x1 - d.x0) >= min && Math.abs(d.y1 - d.y0) >= min) {
      this._zones.push({ x0: Math.min(d.x0, d.x1), y0: Math.min(d.y0, d.y1), x1: Math.max(d.x0, d.x1), y1: Math.max(d.y0, d.y1) }); this._zoneMsg = this._anchor ? "" : this._zoneMsg;
    } else if (Math.abs(d.x1 - d.x0) + Math.abs(d.y1 - d.y0) > 4) this._zoneMsg = "Too small. Drag a bigger box";
    this._zoneUI();
  }
  _zoneDraw() {
    const box = this.shadowRoot?.getElementById("map"); if (!box) return;
    box.querySelectorAll(".zone").forEach(z => z.remove());
    const img = box.querySelector("img"), cv = this._mapCv;
    if (!this._zoning || !img || !cv) return;
    // screen px -> the map box's own px (a dashboard can scale the card with a CSS transform)
    const b = img.getBoundingClientRect(), m = box.getBoundingClientRect(), sk = m.width / (box.offsetWidth || m.width), zs = Math.min(b.width / cv.width, b.height / cv.height);
    const z = zs / sk, ox = (b.left - m.left + (b.width - cv.width * zs) / 2) / sk, oy = (b.top - m.top + (b.height - cv.height * zs) / 2) / sk;
    [...this._zones.map((q, i) => [q, i]), ...(this._draft ? [[this._draft, -1]] : [])].forEach(([q, i]) => {
      const el = document.createElement("div"); el.className = `zone${i < 0 ? " draft" : ""}`;
      Object.assign(el.style, { left: `${ox + Math.min(q.x0, q.x1) * z}px`, top: `${oy + Math.min(q.y0, q.y1) * z}px`,
        width: `${Math.abs(q.x1 - q.x0) * z}px`, height: `${Math.abs(q.y1 - q.y0) * z}px` });
      if (i >= 0) {
        el.innerHTML = `<b title="Remove this zone">×</b>`;
        el.firstChild.onclick = ev => { ev.stopPropagation(); this._zones.splice(i, 1); this._zoneMsg = ""; this._zoneUI(); };
      }
      box.appendChild(el);
    });
  }
  // each box -> [x1, y1, x2, y2, passes] in mm. Picture y runs down, the robot's y runs up, so the corners swap.
  _zonesMm() {
    const a = this._anchor;
    return this._zones.map(q => {
      const [ax, ay] = this._toOrig(q.x0, q.y0), [bx, by] = this._toOrig(q.x1, q.y1);
      const X = [a.x + ax * a.mm, a.x + bx * a.mm], Y = [a.y - ay * a.mm, a.y - by * a.mm];
      return [Math.round(Math.min(...X)), Math.round(Math.min(...Y)), Math.round(Math.max(...X)), Math.round(Math.max(...Y)), 1];
    });
  }
  async _zoneClean() {
    const e = this.shadowRoot.getElementById("err");
    if (!this._anchor || this._anchor.w !== this._imgW || this._anchor.h !== this._imgH) { e.textContent = "The map changed. Press Zone again to redraw."; return; }
    const zs = this._zonesMm(); if (!zs.length) return;
    if (!(await this._prep())) return;
    if (await this._call("vacuum", "send_command", { command: "app_zoned_clean", params: zs }, { entity_id: this._v })) { this._zoneMode(false); this._movClose(); }
  }

  // a segmented control for one of the robot's selects (or the fan list), with app-only options left out
  _seg(boxId, opts, cur, onPick) {
    const box = this.shadowRoot.getElementById(boxId), show = opts.filter(o => !HIDE.has(o)), key = show.join("|") + "/" + cur;
    if (box.dataset.k === key) return;
    box.dataset.k = key;
    box.innerHTML = show.map(o => `<button data-o="${esc(o)}" class="${o === cur ? "on" : ""}" title="${esc(nice(o))}">${ICON[o] ? `<ha-icon icon="${ICON[o]}"></ha-icon>` : ""}<span>${esc(nice(o))}</span></button>`).join("");
    box.querySelectorAll("button").forEach(b => b.onclick = () => onPick(b.dataset.o));
  }
  // Roborock's map picture has a wide empty border; crop to the drawn part so the rooms come out bigger
  _trimMap(src, img) {
    const im = new Image();
    im.onload = () => {
      if (this._mapSrc !== src) return;
      try {
        const w = im.naturalWidth, h = im.naturalHeight, c = document.createElement("canvas"); c.width = w; c.height = h;
        const g = c.getContext("2d"); g.drawImage(im, 0, 0); const d = g.getImageData(0, 0, w, h).data;
        this._imgW = w; this._imgH = h; this._robotPx = findRobot(d, w, h);
        const bg = [d[0], d[1], d[2], d[3]], diff = i => Math.abs(d[i + 3] - bg[3]) > 24 || (d[i + 3] > 24 && Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]) > 36);
        let x0 = w, y0 = h, x1 = -1, y1 = -1;
        for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) if (diff((y * w + x) * 4)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        if (x1 < 0) { img.src = src; return; }
        const pad = Math.round(Math.max(w, h) * 0.02); x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
        const o = document.createElement("canvas"); o.width = x1 - x0 + 1; o.height = y1 - y0 + 1;
        o.getContext("2d").drawImage(im, x0, y0, o.width, o.height, 0, 0, o.width, o.height);
        const rot = parseInt(this._config.map_rotate, 10);   // map_rotate: 90 | 180 | 270 turns the map clockwise
        let out = o;
        if (rot === 90 || rot === 180 || rot === 270) {
          out = document.createElement("canvas");
          out.width = rot === 180 ? o.width : o.height; out.height = rot === 180 ? o.height : o.width;
          const q = out.getContext("2d"); q.translate(out.width / 2, out.height / 2); q.rotate(rot * Math.PI / 180); q.drawImage(o, -o.width / 2, -o.height / 2);
        }
        this._crop = { x0, y0, w: o.width, h: o.height, rot: [90, 180, 270].includes(rot) ? rot : 0 };
        this._mapCv = out; this._mapData = out.getContext("2d").getImageData(0, 0, out.width, out.height); this._mapBase = out.toDataURL("image/png"); this._paintKey = null;
        const seen = new Map(), dd = this._mapData.data;
        for (let i = 0; i < dd.length; i += 4) if (dd[i + 3] > 200) { const k = pack([dd[i], dd[i + 1], dd[i + 2]]); seen.set(k, (seen.get(k) || 0) + 1); }
        this._mapColours = new Set([...seen].filter(([, n]) => n >= 8).map(([k]) => k));
        img.src = this._mapBase; this._mapUI(); this._zoneBtn();
      } catch (x) { this._mapCv = this._mapData = null; img.src = src; this._zoneBtn(); }   // can't read the pixels: show it as it is
    };
    im.onerror = () => { img.src = src; };
    im.src = src;
  }
  _when(iso) {
    const t = new Date(iso); if (isNaN(t)) return null;
    const d = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 864e5);
    const hm = t.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    return [d <= 0 ? "Last run · today" : d === 1 ? "Last run · yday" : "Last run · " + t.toLocaleDateString([], { weekday: "short" }), hm];
  }

  _render() {
    const h = this._hass; if (!h) return;
    // a different language: draw the card again from scratch (in English), so nothing is left in the old language
    if (this.shadowRoot && i18nLang(this._config, h) !== (this._lang || "")) { this._lang = i18nLang(this._config, h); this._i18nOn = false; this._built = false; }
    this._v = this._vac();
    if (!this._v) {
      const r = this.shadowRoot || this.attachShadow({ mode: "open" }); this._built = false; this._i18nWatch(r);
      r.innerHTML = `<style>${cardCss("clean", CSS)}</style><ha-card><div class="head"><div class="title"><div class="name">${esc(this._config.name || "Vacuum")}</div></div></div>
        <div class="setup">Waiting for the robot. Add it in Settings → Devices &amp; services → Add integration → Roborock.</div></ha-card>`;
      return;
    }
    if (!this._built) { this._build(); this._shownLook = this._look(); this._rooms = null; this._mapSrc = null; }   // a redrawn card loads its rooms and map again
    this._swapLook(); this._lookUI();
    if (this._rooms && this._roomsFloor !== this._floorKey()) this._floorChanged();
    if (!this._rooms) this._loadRooms();
    const progKey = this._schedIds().join();   // (re)load programmes when they're added or removed anywhere
    if (progKey !== this._progKey && !this._progsLoading) { this._progKey = progKey; this._progsLoading = true; this._schedLoad().then(() => { this._progsLoading = false; this._schedStrip(); }); }
    const r = this.shadowRoot, v = h.states[this._v], a = v.attributes;
    this._schedStrip();
    r.getElementById("name").textContent = this._config.name || a.friendly_name || "Vacuum";
    if (this._config.map_height) r.getElementById("card").style.setProperty("--vac-map-height", `${parseInt(this._config.map_height, 10)}px`);

    // status line: vacuum state + the richer status sensor, current room while cleaning, error text when stuck
    const [label, cls] = STATES[v.state] || [v.state, ""];
    const err = this._st(this._find("sensor", /vacuum_error/)), status = this._st(this._find("sensor", /(^|\.|_)status$/))?.state;
    const room = this._st(this._find("sensor", /current_room/))?.state, prog = Number(this._st(this._find("sensor", /cleaning_progress/))?.state);
    r.getElementById("card").className = cls;
    r.getElementById("st").textContent = label;
    let sub = "";
    if (v.state === "error") sub = err && err.state !== "none" ? err.state.replace(/_/g, " ") : "";
    else if (v.state === "cleaning") sub = [DETAIL[status] && DETAIL[status] !== "Cleaning" ? DETAIL[status] : "", room].filter(Boolean).join(" · ");
    else if (DETAIL[status] && DETAIL[status] !== label) sub = DETAIL[status];
    r.getElementById("sub").textContent = sub ? "· " + sub : "";
    // say what's wrong and what to do, in a banner you can't miss
    const dockErr = this._st(this._find("sensor", /dock_error/))?.state;
    const alertT = v.state === "error" ? `<b>${esc(sub ? sub[0].toUpperCase() + sub.slice(1) : "It's stuck")}.</b> Sort it out, then press Clean all or Dock.`
      : dockErr && !["ok", "none"].includes(dockErr) ? `<b>Dock: ${esc(dockErr.replace(/_/g, " "))}.</b> Check the dock's tanks.` : "";
    r.getElementById("alert").hidden = !alertT; if (r.getElementById("alertT").innerHTML !== alertT) r.getElementById("alertT").innerHTML = alertT;
    // the picture follows what the robot is doing
    const drying = Number(this._st(this._find("sensor", /mop_drying_remaining_time/))?.state) > 0;
    const mode = v.state === "error" ? "error" : v.state === "cleaning" ? "cleaning" : v.state === "returning" ? "returning" : v.state === "paused" ? "paused"
      : v.state !== "docked" ? "idle" : /wash/.test(status || "") ? "washing" : status === "emptying_the_bin" ? "emptying"
      : drying || status === "air_drying_stopping" ? "drying" : status === "charging" ? "charging" : "docked";
    this._dockLearn(status);
    const kind = this._dockKind(), artBox = r.getElementById("art"), dry = [/water_shortage/, /clean_water_box|clean_box_empty/].some(re => this._st(this._find("binary_sensor", re))?.state === "on") || dockErr === "water_empty", full = this._st(this._find("binary_sensor", /dirty_water_box|dirty_box_full/))?.state === "on" || dockErr === "waste_water_tank_full", artKey = this._look() + "/" + kind + "/" + mode + (dry ? "/dry" : "") + (full ? "/full" : "");
    const dv = h.devices?.[h.entities?.[this._v]?.device_id];   // the robot's own name (renamed from the card = device name_by_user)
    r.getElementById("robotName").textContent = this._config.robot_name || dv?.name_by_user || dv?.name || a.friendly_name || "Robot";
    if (artBox.dataset.k !== artKey) {
      artBox.dataset.k = artKey;
      artBox.innerHTML = robotArt(this._look(), mode, kind, dry, full);
    }
    const pg = r.getElementById("prog"); pg.hidden = !(v.state === "cleaning" && prog > 0);
    r.getElementById("progbar").style.width = `${Math.min(100, prog || 0)}%`;

    const imgs = Object.values(h.entities).filter(x => x.device_id === h.entities[this._v]?.device_id && x.entity_id.startsWith("image."));
    const pick = this._mapPick(imgs); this._mapFirst = !pick || pick === imgs[0];
    const map = this._st(pick?.entity_id); this._mapEnt = pick?.entity_id;
    const mapBox = r.getElementById("map");
    if (!map && this._mapShown && this._mapShown !== this._mapEnt) {   // no picture for this floor yet: don't leave another floor's up
      mapBox.innerHTML = this._noMap(); this._mapShown = null; this._mapSrc = null; this._mapCv = this._mapData = null;
    }
    if (map?.attributes.entity_picture) {
      const src = `${map.attributes.entity_picture}&t=${encodeURIComponent(map.state)}`;
      let img = mapBox.querySelector("img");
      if (!img) { mapBox.innerHTML = `<span class="tag" id="tag"></span><div class="hint" id="maphint" hidden></div>`; img = document.createElement("img"); img.alt = "Map"; mapBox.prepend(img); }
      this._mapShown = this._mapEnt;
      if (this._mapSrc !== src) { this._mapSrc = src; this._trimMap(src, img); }
      const tag = r.getElementById("tag"), live = v.state === "cleaning";
      tag.className = `tag${live ? " live" : ""}`;
      tag.innerHTML = live ? `Live${room ? " · " + esc(room) : ""}` : `<ha-icon icon="mdi:map-outline"></ha-icon>${esc(this._config.where ? this._config.where[0].toUpperCase() + this._config.where.slice(1) : (map.attributes.friendly_name || "Map").replace(/^.*?(Map \d+)$/, "$1"))}`;
    }

    this._zoneBtn();
    const batId = this._find("sensor", /battery/);
    const bat = Number(this._st(batId)?.state ?? a.battery_level), C = 2 * Math.PI * 24;
    r.getElementById("bat").textContent = isNaN(bat) ? "–" : `${bat}%`;
    const br = r.getElementById("batring");
    br.style.strokeDashoffset = C * (1 - (isNaN(bat) ? 0 : bat) / 100); br.style.stroke = bat < 20 ? "var(--bad)" : bat < 40 ? "var(--warn)" : "var(--ok)";
    r.getElementById("chg").hidden = this._st(this._find("binary_sensor", /(^|_)charging$/))?.state !== "on";
    r.getElementById("area").textContent = this._fmt(this._find("sensor", /(^|\.|_)cleaning_area$/));
    r.getElementById("time").textContent = this._fmt(this._find("sensor", /(^|\.|_)cleaning_time$/));
    const [lastL, last] = this._when(this._st(this._find("sensor", /last_clean_begin/))?.state) || [];
    r.getElementById("lastL").textContent = lastL || "Last run"; r.getElementById("last").textContent = last || "–";

    const busy = v.state === "cleaning", paused = v.state === "paused";
    const sb = r.getElementById("start");
    sb.className = `main${busy ? " pause" : ""}`;
    r.getElementById("startI").setAttribute("icon", busy ? "mdi:pause" : "mdi:play");
    r.getElementById("startT").textContent = busy ? "Pause" : paused ? "Resume" : "Clean all";
    r.getElementById("dock").disabled = v.state === "docked";

    this._seg("fan", a.fan_speed_list || [], a.fan_speed, f => this._call("vacuum", "set_fan_speed", { fan_speed: f }, { entity_id: this._v }));

    // mop: the Roborock integration's own selects on this device
    const segSel = (boxId, id) => {
      const s = id && this._hass.states[id]; if (!s || s.state === "unavailable") { r.getElementById(boxId).innerHTML = ""; r.getElementById(boxId).dataset.k = ""; return false; }
      this._seg(boxId, s.attributes.options || [], s.state, o => this._call("select", "select_option", { option: o }, { entity_id: id }));
      return true;
    };
    const cmId = this._find("select", /cleaning_mode/), wmId = !cmId && this._waterMode();
    let mc, mopping;
    if (wmId) {   // no cleaning_mode select: Vacuum = mop intensity off, Vac + mop = back to the last water level
      const ws = this._hass.states[wmId].state, cur = ws === "off" ? "vacuum" : this._st(wmId) ? "vac_and_mop" : "";
      if (cur === "vac_and_mop") { try { localStorage.setItem("rbb-water-" + wmId, ws); } catch (e) {} }
      this._seg("mopc", ["vacuum", "vac_and_mop"], cur, o => this._setMode(o));
      mc = true; mopping = ws !== "off";
    } else {
      mc = segSel("mopc", cmId);
      mopping = !mc || this._st(cmId)?.state !== "vacuum";   // water + route only matter when it mops
    }
    const mi = segSel("mopi", this._find("select", /mop_intensity/)), mm = segSel("mopm", this._find("select", /mop_mode/));
    r.getElementById("mopbox").hidden = !mc;
    r.getElementById("mopbox2").hidden = !(mopping && mi);
    // cleaning pattern (the app's route): always shown, greyed out while it only vacuums
    r.getElementById("routebox").hidden = !mm;
    r.getElementById("mopm").classList.toggle("dim", !mopping);
    r.getElementById("routeN").textContent = mopping ? "" : "for mopping";
    r.getElementById("mopi").previousElementSibling.hidden = r.getElementById("mopi").hidden = !mi;

    // dock (self-empty / mop-wash docks): whatever of these the integration exposes for this robot
    const dockRows = [
      ["Dock", "mdi:home-outline", this._find("sensor", /dock_error/), s => s.state === "ok" || s.state === "none" ? ["OK", ""] : [s.state.replace(/_/g, " "), "bad"]],
      ["Mops", "mdi:weather-windy", this._find("sensor", /mop_drying_remaining_time/), s => Number(s.state) > 0 ? ["Drying, " + this._dur(s.entity_id) + " left", "run"] : ["Dry", ""]],
      ["Clean water", "mdi:cup-water", this._find("binary_sensor", /water_shortage/), s => s.state === "on" ? ["Refill", "warn"] : ["OK", ""]],
      ["Water box", "mdi:water-check-outline", this._find("binary_sensor", /water_box_attached/), s => s.state === "on" ? ["Fitted", ""] : ["Not fitted", "warn"]],
      ["Mop pads", "mdi:checkbox-blank-circle-outline", this._find("binary_sensor", /mop_attached/), s => s.state === "on" ? ["Fitted", ""] : ["Not fitted", "warn"]],
    ].map(([n, icon, id, f]) => { const s = this._st(id); if (!s) return ""; const [t, c] = f(s); return `<div class="chip ${c}"><ha-icon icon="${icon}"></ha-icon><span>${n}</span><b>${esc(t)}</b></div>`; }).join("");
    const d2 = r.getElementById("dock2"); if (d2.dataset.k !== dockRows) { d2.dataset.k = dockRows; d2.innerHTML = dockRows; }
    r.getElementById("dockbox").hidden = !dockRows;

    // bin: runs since it was last emptied = lifetime clean count - count saved when "Emptied" was pressed
    this._countId = this._find("sensor", /clean(ing)?_count/);
    const count = Number(this._st(this._countId)?.state), at = Number(this._st(this._config.bin_helper)?.state);
    const bin = r.getElementById("bin");
    bin.hidden = isNaN(count) || isNaN(at);
    if (!bin.hidden) {
      const runs = Math.max(0, count - at), full = runs >= this._config.bin_every;
      bin.className = `bin${full && at > 0 ? " full" : ""}`;
      // helper starts at 0, and a second-hand robot already has a big lifetime count
      r.getElementById("binT").textContent = at === 0 ? "Press Emptied the next time you empty the bin" : full ?`Empty the bin: ${runs} runs since it was last emptied`
        : runs ? `${runs} run since the bin was emptied` : "Bin emptied";
    }

    const LC = 2 * Math.PI * 20;
    const life = Object.entries(LIFE).map(([k, [name, total, icon]]) => {
      const s = this._st(this._find("sensor", new RegExp(`${k}_time_left`)));
      if (!s) return "";
      const left = toH(Number(s.state), s.attributes.unit_of_measurement), pct = Math.max(0, Math.min(100, left / total * 100));
      const col = pct < 15 ? "var(--bad)" : pct < 35 ? "var(--warn)" : "var(--ok)";
      return `<div><div class="g"><svg viewBox="0 0 46 46"><circle class="bg" cx="23" cy="23" r="20"/><circle cx="23" cy="23" r="20" stroke="${col}" stroke-linecap="round"
        stroke-dasharray="${LC}" stroke-dashoffset="${LC * (1 - pct / 100)}"/></svg><ha-icon icon="${icon}"></ha-icon></div>${name}<small>${Math.round(left)} h</small></div>`;
    }).join("");
    const lb = r.getElementById("life"); if (lb.dataset.k !== life) { lb.dataset.k = life; lb.innerHTML = life; }
  }
}

// ---------- schedules ----------
// Each programme is a normal HA automation (id mmb_vac_<robot>_<n>), so it runs with no dashboard open and shows in Settings → Automations.
// The programme itself is kept as JSON in the automation's description, so the pop-up can open it again exactly as saved.
// Steps run one after another: load the map, set the mode, send the rooms,
// wait for it to leave the dock, then wait until it's docked and settled for 90 s before the next step.
const DAYS = [["mon", "M"], ["tue", "T"], ["wed", "W"], ["thu", "T"], ["fri", "F"], ["sat", "S"], ["sun", "S"]];
const MODES = [["vacuum", "Hoover", "mdi:robot-vacuum"], ["vac_and_mop", "Hoover + mop", "mdi:water-plus-outline"], ["mop", "Mop", "mdi:water-outline"]];
const SCHED_TAG = "mmb-vac:";
const daysText = d => d.length === 7 ? "Every day" : d.join() === "mon,tue,wed,thu,fri" ? "Weekdays" : d.join() === "sat,sun" ? "Weekends"
  : d.map(x => x[0].toUpperCase() + x.slice(1, 3)).join(", ");
const SUGGEST = rooms => {
  const f = re => rooms.filter(([, n]) => re.test(n)).map(([id]) => Number(id));
  const living = f(/living|lounge|front room/i), kitchen = f(/kitchen/i), all = rooms.map(([id]) => Number(id));
  return [
    { name: "Morning hoover", icon: "mdi:weather-sunset-up", time: "07:00", days: ["mon", "tue", "wed", "thu", "fri"], steps: [{ rooms: living.length ? living : all.slice(0, 1), mode: "vacuum", fan: "balanced", water: "medium", passes: 1 }] },
    { name: "Lunchtime kitchen", icon: "mdi:silverware-fork-knife", time: "12:00", days: DAYS.map(([d]) => d), steps: [{ rooms: kitchen.length ? kitchen : all.slice(-1), mode: "vacuum", fan: "turbo", water: "medium", passes: 1 }] },
    { name: "Weekend deep clean", icon: "mdi:calendar-weekend-outline", time: "10:00", days: ["sat"], steps: [{ rooms: all, mode: "vacuum", fan: "max", water: "medium", passes: 2 }, { rooms: all, mode: "mop", fan: "balanced", water: "high", passes: 1 }] },
  ];
};
const SCHED_CSS = `
.nextline { display:flex; align-items:center; gap:8px; font-size:14px; margin:0 0 8px; color:var(--muted); } .nextline ha-icon { color:var(--acc); --mdc-icon-size:20px; } .nextline b { color:var(--fg); }
/* schedule in the same style as the Clean with / Suction controls */
#schedbox .prog-list { gap:4px; padding:4px; border-radius:14px; background:#0000002e; border:1px solid #ffffff12; margin-bottom:8px; }
#schedbox .pg { padding:9px 10px; gap:10px; border-radius:10px; background:transparent; border:0; }
#schedbox .pg + .pg { box-shadow:0 -1px 0 #ffffff12; }
#schedbox .pg .t { font-size:20px; } #schedbox .pg .n { font-size:14px; } #schedbox .pg .d, #schedbox .pg .s, #schedbox .ro { font-size:12px; }
#schedbox .pg .acts2 button:not(.sw) { background:transparent; border-color:transparent; color:var(--muted); }
#schedbox .pg .acts2 button:not(.sw):hover { background:#ffffff14; color:var(--fg); }
#schedbox .sw { width:40px; height:24px; } #schedbox .sw::after { width:18px; height:18px; } #schedbox .sw.on::after { left:19px; }
#schedbox .prog-list > .ro { padding:8px 10px; }
.sched { width:100%; margin-top:10px; display:flex; align-items:center; gap:10px; padding:11px 12px; text-align:left; font-size:14px; }
.sched > ha-icon { color:var(--acc); --mdc-icon-size:22px; } .sched span { flex:1; min-width:0; } .sched small { display:block; color:var(--muted); font-size:12px; }
.sched b { font-weight:800; } .sched em { font-style:normal; color:var(--acc); font-weight:800; white-space:nowrap; }
.modal { position:fixed; inset:0; z-index:9; background:#06101dcc; -webkit-backdrop-filter:blur(6px); backdrop-filter:blur(6px); display:flex; align-items:flex-start; justify-content:center; padding:4vh 12px; overflow:auto; }
.sheet { width:min(640px,100%); background:#14263f; border:1px solid #ffffff26; border-radius:22px; box-shadow:0 20px 60px #0008; padding:18px; color:var(--fg); }
.sheet h3 { margin:0; font-size:20px; font-weight:800; flex:1; } .shead { display:flex; align-items:center; gap:10px; margin-bottom:14px; }
.shead button { padding:7px 10px; } .x { border-radius:50%; width:40px; height:40px; display:grid; place-items:center; padding:0; }
.prog-list { display:grid; gap:10px; }
.pg { display:grid; grid-template-columns:auto 1fr auto; gap:12px; align-items:center; padding:12px 14px; border-radius:16px; background:#ffffff10; border:1px solid #ffffff14; }
.pg.off { opacity:.5; } .pg .t { font-size:26px; font-weight:800; font-variant-numeric:tabular-nums; letter-spacing:-.02em; }
.pg .n { font-weight:800; } .pg .d { color:var(--muted); font-size:13px; } .pg .s { font-size:13px; margin-top:3px; color:#dce9f7; }
.pg .acts2 { display:flex; gap:6px; align-items:center; } .pg .acts2 button { padding:8px; border-radius:10px; display:grid; place-items:center; }
.sw { position:relative; width:46px; height:28px; border-radius:999px; background:#ffffff26; border:0; padding:0; flex:none; }
.sw::after { content:""; position:absolute; left:3px; top:3px; width:22px; height:22px; border-radius:50%; background:#fff; transition:left .2s; }
.sw.on { background:var(--ok); } .sw.on::after { left:21px; }
.ro { font-size:12px; color:var(--muted); }
.addrow { display:flex; flex-wrap:wrap; gap:8px; margin-top:12px; } .addrow button { display:flex; align-items:center; gap:6px; padding:9px 13px; font-weight:700; font-size:14px; border-radius:12px; }
.addrow .new { background:var(--fg); color:#0b1a2e; border-color:var(--fg); }
.fld { display:grid; gap:6px; margin-bottom:14px; } .fld > label { font-size:11px; text-transform:uppercase; letter-spacing:.08em; color:var(--muted); font-weight:800; }
.fld input[type=text], .fld input[type=time] { font:inherit; font-size:16px; color:var(--fg); background:#0000002e; border:1px solid #ffffff26; border-radius:12px; padding:10px 12px; width:100%; box-sizing:border-box; color-scheme:dark; }
.fld input[type=time] { font-size:28px; font-weight:800; width:auto; justify-self:start; padding:6px 12px; }
.days, .chipset { display:flex; flex-wrap:wrap; gap:4px; padding:4px; border-radius:14px; background:#0000002e; border:1px solid #ffffff12; }
.days button { flex:1; min-width:0; height:38px; border-radius:10px; padding:0; font-weight:800; background:transparent; border-color:transparent; color:var(--muted); }
.days button.on, .chipset button.on { background:var(--fg); border-color:var(--fg); color:#0b1a2e; box-shadow:0 2px 8px #0003; }
.chipset button { flex:1 1 46px; min-width:0; padding:7px 4px; border-radius:10px; font-size:12px; font-weight:700; display:flex; flex-direction:column; align-items:center; gap:2px;
  background:transparent; border-color:transparent; color:var(--muted); white-space:nowrap; }
.chipset button ha-icon { --mdc-icon-size:19px; }
.step .row2 > div { flex:1 1 260px; } .step .row2 > .wide { flex-basis:100%; }
.step { position:relative; padding:12px; border-radius:16px; background:#ffffff0d; border:1px solid #ffffff1a; margin-bottom:10px; display:grid; gap:10px; }
.step .sh { display:flex; align-items:center; gap:8px; font-weight:800; } .step .sh span { flex:1; }
.step .sh button { padding:5px 8px; border-radius:9px; display:grid; place-items:center; } .step .sh ha-icon { --mdc-icon-size:18px; }
.step .row2 { display:flex; flex-wrap:wrap; gap:10px 16px; align-items:flex-start; } .step .row2 > div { display:grid; gap:6px; }
.step small { font-size:11px; text-transform:uppercase; letter-spacing:.06em; color:var(--muted); font-weight:800; }
.note { font-size:13px; color:var(--warn); background:#ffc15e1f; border-radius:12px; padding:8px 10px; display:flex; gap:8px; align-items:flex-start; }
.note ha-icon { --mdc-icon-size:18px; flex:none; }
.foot { display:flex; gap:8px; margin-top:16px; flex-wrap:wrap; } .foot button { padding:11px 16px; font-weight:800; display:flex; align-items:center; gap:6px; }
.foot .save { flex:1; justify-content:center; background:var(--fg); border:0; color:#0b1a2e; box-shadow:0 2px 8px #0003; }
.foot .del { color:var(--bad); }
.serr { color:var(--bad); font-size:13px; margin-top:8px; min-height:1em; }
`;
const SchedMixin = {
  _schedIds() {   // this robot's programmes = automations whose id starts mmb_vac_<robot>_
    const pre = `mmb_vac_${this._v.split(".")[1]}_`;
    return Object.keys(this._hass.states).filter(e => e.startsWith("automation.") && String(this._hass.states[e].attributes.id || "").startsWith(pre));
  },
  async _schedLoad() {
    const out = [];
    for (const e of this._schedIds()) {
      const id = this._hass.states[e].attributes.id;
      try {
        const cfg = await this._hass.callApi("GET", `config/automation/config/${id}`);
        const p = JSON.parse(String(cfg.description || "").split(SCHED_TAG)[1] || "null");
        if (p) out.push({ ...p, id, entity: e });
      } catch (x) { /* not readable (not an admin) - the list below falls back to the automation's own name */ }
    }
    this._progs = out.sort((a, b) => a.time.localeCompare(b.time));
  },
  _nextRun() {
    const now = new Date(); let best = null;
    for (const p of this._progs || []) {
      if (this._hass.states[p.entity]?.state !== "on") continue;
      const [h, m] = p.time.split(":").map(Number);
      for (let i = 0; i < 8; i++) {
        const d = new Date(now); d.setDate(now.getDate() + i); d.setHours(h, m, 0, 0);
        if (d <= now || !p.days.includes(DAYS[(d.getDay() + 6) % 7][0])) continue;
        if (!best || d < best.at) best = { at: d, p }; break;
      }
    }
    return best;
  },
  // the schedule lives on the card under the controls; only the editor is a pop-up
  _schedStrip() {
    const box = this.shadowRoot.getElementById("schedbox"); if (!box) return;
    const off = !!this._config.carry || this._config.schedule === false;
    this.shadowRoot.getElementById("schedwrap").hidden = off; if (off) return;
    const nx = this._nextRun(), extra = (this._config.also_show || []).filter(e => this._hass.states[e]);
    const when = nx ? (nx.at.toDateString() === new Date().toDateString() ? "today" : nx.at.toDateString() === new Date(Date.now() + 864e5).toDateString() ? "tomorrow" : nx.at.toLocaleDateString([], { weekday: "long" })) : "";
    const row = p => { const on = this._hass.states[p.entity]?.state === "on";
      return `<div class="pg ${on ? "" : "off"}"><div class="t">${esc(p.time)}</div><div><div class="n">${esc(p.name)}</div><div class="d">${daysText(p.days)}</div>
        <div class="s">${p.steps.map((s, i) => `${i + 1}. ${esc(this._stepText(s))}`).join(" → ")}</div></div>
        <div class="acts2"><button class="sw ${on ? "on" : ""}" data-tog="${p.entity}" title="${on ? "On" : "Off"}"></button><button data-ed="${p.id}" title="Edit"><ha-icon icon="mdi:pencil"></ha-icon></button></div></div>`; };
    const other = e => { const s = this._hass.states[e], on = s.state === "on";
      return `<div class="pg ${on ? "" : "off"}"><div class="t"><ha-icon icon="mdi:cog-outline"></ha-icon></div><div><div class="n">${esc(s.attributes.friendly_name || e)}</div><div class="ro">Set up separately in Home Assistant</div></div>
        <div class="acts2"><button class="sw ${on ? "on" : ""}" data-tog="${e}"></button></div></div>`; };
    const html = `${nx ? `<div class="nextline"><ha-icon icon="mdi:calendar-clock"></ha-icon><span>Next: <b>${esc(nx.p.name)}</b> · ${when} ${nx.p.time}</span></div>` : ""}
      <div class="prog-list">${(this._progs || []).map(row).join("") || `<div class="ro" style="padding:2px">No programmes yet. Start from a suggestion or make your own.</div>`}${extra.map(other).join("")}</div>
      <div class="seg addseg"><button class="on" id="snew" title="New programme"><ha-icon icon="mdi:plus"></ha-icon><span>New</span></button>
        ${(this._progs || []).length < 3 ? SUGGEST(this._rooms || []).map((s, i) => `<button data-sg="${i}" title="${esc(s.name)}"><ha-icon icon="${s.icon}"></ha-icon><span>${esc(s.name.split(" ")[0])}</span></button>`).join("") : ""}</div>`;
    if (box.dataset.k === html) return;
    box.dataset.k = html; box.innerHTML = html;
    box.querySelector("#snew").onclick = () => this._schedEdit({ name: "", time: "09:00", days: ["mon", "tue", "wed", "thu", "fri"], steps: [{ rooms: [], mode: "vacuum", fan: "balanced", water: "medium", passes: 1 }] });
    box.querySelectorAll("[data-sg]").forEach(b => b.onclick = () => this._schedEdit(JSON.parse(JSON.stringify(SUGGEST(this._rooms || [])[b.dataset.sg]))));
    box.querySelectorAll("[data-ed]").forEach(b => b.onclick = () => this._schedEdit(JSON.parse(JSON.stringify(this._progs.find(p => p.id === b.dataset.ed)))));
    box.querySelectorAll("[data-tog]").forEach(b => b.onclick = () => this._call("automation", this._hass.states[b.dataset.tog].state === "on" ? "turn_off" : "turn_on", {}, { entity_id: b.dataset.tog }));
  },
  _roomName(id) { return (this._rooms || []).find(([r]) => Number(r) === Number(id))?.[1] || `Room ${id}`; },
  _stepText(s) { return `${MODES.find(m => m[0] === s.mode)?.[1] || s.mode} ${s.rooms.length === (this._rooms || []).length ? "everywhere" : s.rooms.map(r => this._roomName(r)).join(", ")}${s.mode !== "vacuum" && s.route && s.route !== "standard" ? " · " + nice(s.route) : ""}${s.passes > 1 ? " ×" + s.passes : ""}`; },
  _modalOpen() {
    this._modal = this._modal || document.createElement("div");
    this._modal.className = "modal"; if (!this._modal.isConnected) this.shadowRoot.appendChild(this._modal);
    this._modal.onclick = e => { if (e.target === this._modal) this._schedClose(); };
  },
  _schedClose() { this._modal?.remove(); this._edit = null; this.shadowRoot.getElementById("schedbox").dataset.k = ""; this._schedStrip(); },
  // "Name your robot" - pick from the list or type your own; saved as the device's name in Home Assistant
  _nameOpen() {
    const h = this._hass, id = h.entities?.[this._v]?.device_id, d = h.devices?.[id] || {}, cur = d.name_by_user || d.name || "";
    this._modalOpen();
    this._modal.innerHTML = `<div class="sheet"><div class="shead"><ha-icon icon="mdi:robot-vacuum"></ha-icon><h3>Name your robot</h3><button class="x" id="sx"><ha-icon icon="mdi:close"></ha-icon></button></div>
      <div class="fld"><label>Name</label><input type="text" id="rname" maxlength="40" value="${esc(cur)}" placeholder="Type your own"></div>
      ${ROBOT_NAMES.map(([g, list]) => `<div class="namegrp fld"><label>${esc(g)}</label><div class="chipset">${list.map(n => `<button data-nm="${esc(n)}" class="${n === cur ? "on" : ""}">${esc(n)}</button>`).join("")}</div></div>`).join("")}
      <div class="foot"><button class="save" id="nsave"><ha-icon icon="mdi:content-save-outline"></ha-icon>Save</button>
        ${d.name_by_user ? `<button id="nreset" title="Back to ${esc(d.name || "")}"><ha-icon icon="mdi:undo"></ha-icon>Original name</button>` : ""}</div>
      <div class="ro" style="margin-top:8px">Changes the name in Home Assistant. The Roborock app keeps its own name.</div><div class="serr" id="serr"></div></div>`;
    const m = this._modal, inp = m.querySelector("#rname");
    m.querySelector("#sx").onclick = () => this._schedClose();
    m.querySelectorAll("[data-nm]").forEach(b => b.onclick = () => { inp.value = b.dataset.nm; m.querySelectorAll("[data-nm]").forEach(x => x.classList.toggle("on", x === b)); });
    inp.oninput = () => m.querySelectorAll("[data-nm]").forEach(x => x.classList.toggle("on", x.dataset.nm === inp.value.trim()));
    const save = async v => {
      try { await h.callWS({ type: "config/device_registry/update", device_id: id, name_by_user: v }); this._schedClose(); }
      catch (x) { m.querySelector("#serr").textContent = /unauthorized|admin/i.test(x.code || x.message || "") ? "Only a Home Assistant admin can rename it." : `Couldn't save: ${x.message || x}`; }
    };
    m.querySelector("#nsave").onclick = () => { const v = inp.value.trim(); if (!v) return m.querySelector("#serr").textContent = "Pick or type a name."; save(v === d.name ? null : v); };
    if (d.name_by_user) m.querySelector("#nreset").onclick = () => save(null);
  },
  _schedEdit(p) {
    this._edit = p; this._modalOpen();
    const fans = (this._hass.states[this._v].attributes.fan_speed_list || []).filter(f => !HIDE.has(f));
    const waters = (this._st(this._find("select", /mop_intensity/))?.attributes.options || []).filter(o => !HIDE.has(o));
    const routes = (this._st(this._find("select", /mop_mode/))?.attributes.options || []).filter(o => !HIDE.has(o));
    p.steps.forEach(s => { if (s.mode !== "vacuum" && routes.length && !routes.includes(s.route)) s.route = routes.includes("standard") ? "standard" : routes[0]; });
    const canMop = !!this._find("select", /cleaning_mode/) || !!this._waterMode(), modes = this._find("select", /cleaning_mode/) ? MODES : MODES.filter(([m]) => m !== "mop");
    const chips = (key, i, opts, cur, icons) => `<div class="chipset">${opts.map(([v, t, ic]) => `<button data-k="${key}" data-i="${i}" data-v="${esc(v)}" class="${String(v) === String(cur) ? "on" : ""}">${ic ? `<ha-icon icon="${ic}"></ha-icon>` : ""}${esc(t)}</button>`).join("")}</div>`;
    const steps = p.steps.map((s, i) => `<div class="step"><div class="sh"><span>Step ${i + 1}</span>
        ${i ? `<button data-up="${i}" title="Move up"><ha-icon icon="mdi:arrow-up"></ha-icon></button>` : ""}${p.steps.length > 1 ? `<button data-rm="${i}" title="Remove step"><ha-icon icon="mdi:trash-can-outline"></ha-icon></button>` : ""}</div>
      <div><small>Rooms</small><div class="chipset">${(this._rooms || []).map(([id, n]) => `<button data-room="${id}" data-i="${i}" class="${s.rooms.includes(Number(id)) ? "on" : ""}"><ha-icon icon="${roomIcon(n)}"></ha-icon>${esc(n)}</button>`).join("")}</div></div>
      ${canMop ? `<div><small>Clean with</small>${chips("mode", i, modes, s.mode)}</div>` : ""}
      <div class="row2">${s.mode !== "mop" ? `<div class="wide"><small>Suction</small>${chips("fan", i, fans.map(f => [f, nice(f), ICON[f]]), s.fan)}</div>` : ""}
        ${s.mode !== "vacuum" && waters.length ? `<div><small>Mop water</small>${chips("water", i, waters.map(w => [w, nice(w), ICON[w]]), s.water)}</div>` : ""}
        ${s.mode !== "vacuum" && routes.length ? `<div><small>Cleaning pattern</small>${chips("route", i, routes.map(o => [o, nice(o), ICON[o]]), s.route)}</div>` : ""}
        <div><small>Passes</small>${chips("passes", i, [[1, "Once"], [2, "Twice"]], s.passes)}</div></div>
      ${s.mode !== "vacuum" ? `<div class="note"><ha-icon icon="mdi:power-plug-outline"></ha-icon><span>Mopping needs the dock switched on, so it can wash the pads afterwards.${this._config.dock_hours ? ` Yours has power ${esc(this._config.dock_hours)}.` : ""}</span></div>` : ""}
    </div>`).join("");
    this._modal.innerHTML = `<div class="sheet"><div class="shead"><button id="sback"><ha-icon icon="mdi:arrow-left"></ha-icon></button><h3>${p.id ? "Edit programme" : "New programme"}</h3><button class="x" id="sx"><ha-icon icon="mdi:close"></ha-icon></button></div>
      <div class="fld"><label>Name</label><input type="text" id="pname" maxlength="40" placeholder="e.g. Morning hoover" value="${esc(p.name)}"></div>
      <div class="fld"><label>Time</label><input type="time" id="ptime" value="${esc(p.time)}"></div>
      <div class="fld"><label>Days</label><div class="days">${DAYS.map(([d, l]) => `<button data-day="${d}" class="${p.days.includes(d) ? "on" : ""}" title="${d}">${l}</button>`).join("")}</div></div>
      <div class="fld"><label>Steps (one after another)</label>${steps}<div class="addrow" style="margin-top:0"><button id="sadd"><ha-icon icon="mdi:plus"></ha-icon>Add a step</button></div></div>
      <div class="foot"><button class="save" id="ssave"><ha-icon icon="mdi:content-save-outline"></ha-icon>Save</button>
        ${p.id ? `<button id="srun"><ha-icon icon="mdi:play"></ha-icon>Run now</button><button class="del" id="sdel"><ha-icon icon="mdi:trash-can-outline"></ha-icon>Delete</button>` : ""}</div>
      <div class="serr" id="serr"></div></div>`;
    const m = this._modal, keep = () => { p.name = m.querySelector("#pname").value; p.time = m.querySelector("#ptime").value || p.time; };
    const redo = () => { keep(); this._schedEdit(p); };
    m.querySelector("#sx").onclick = () => this._schedClose();
    m.querySelector("#sback").onclick = () => this._schedClose();
    m.querySelectorAll("[data-day]").forEach(b => b.onclick = () => { const d = b.dataset.day; p.days = p.days.includes(d) ? p.days.filter(x => x !== d) : DAYS.map(([x]) => x).filter(x => x === d || p.days.includes(x)); redo(); });
    m.querySelectorAll("[data-room]").forEach(b => b.onclick = () => { const s = p.steps[b.dataset.i], r = Number(b.dataset.room); s.rooms = s.rooms.includes(r) ? s.rooms.filter(x => x !== r) : [...s.rooms, r]; redo(); });
    m.querySelectorAll("[data-k]").forEach(b => b.onclick = () => { const s = p.steps[b.dataset.i]; s[b.dataset.k] = b.dataset.k === "passes" ? Number(b.dataset.v) : b.dataset.v; redo(); });
    m.querySelectorAll("[data-rm]").forEach(b => b.onclick = () => { p.steps.splice(Number(b.dataset.rm), 1); redo(); });
    m.querySelectorAll("[data-up]").forEach(b => b.onclick = () => { const i = Number(b.dataset.up); [p.steps[i - 1], p.steps[i]] = [p.steps[i], p.steps[i - 1]]; redo(); });
    m.querySelector("#sadd").onclick = () => { const l = p.steps[p.steps.length - 1]; p.steps.push({ ...l, rooms: [...l.rooms], mode: canMop && l.mode === "vacuum" ? "mop" : l.mode }); redo(); };
    m.querySelector("#ssave").onclick = () => { keep(); this._schedSave(p); };
    if (p.id) {
      m.querySelector("#sdel").onclick = async () => {
        if (!confirm(this._lang === "es" ? `¿Eliminar "${p.name}"?` : this._lang === "de" ? `"${p.name}" löschen?` : `Delete "${p.name}"?`)) return;
        try { await this._hass.callApi("DELETE", `config/automation/config/${p.id}`); await new Promise(r => setTimeout(r, 600)); await this._schedLoad(); this._schedClose(); }
        catch (x) { m.querySelector("#serr").textContent = `Couldn't delete it: ${x.message || x.body?.message || x}`; }
      };
      m.querySelector("#srun").onclick = () => { this._call("automation", "trigger", { skip_condition: true }, { entity_id: p.entity }); this._schedClose(); };
    }
  },
  async _schedSave(p) {
    const e = this._modal.querySelector("#serr");
    if (!p.name.trim()) return e.textContent = "Give it a name.";
    if (!p.days.length) return e.textContent = "Pick at least one day.";
    if (p.steps.some(s => !s.rooms.length)) return e.textContent = "Every step needs at least one room.";
    const id = p.id || `mmb_vac_${this._v.split(".")[1]}_${Date.now()}`;
    const { id: _a, entity: _b, ...keepP } = p;
    try {
      await this._hass.callApi("POST", `config/automation/config/${id}`, this._schedAutomation(keepP));
      await new Promise(r => setTimeout(r, 800)); await this._schedLoad(); this._schedClose();
    } catch (x) { e.textContent = x.status_code === 401 || x.status === 401 ? "Only a Home Assistant admin can change schedules." : `Couldn't save: ${x.message || x.body?.message || x}`; }
  },
  // the automation that runs a programme
  _schedAutomation(p) {
    const V = this._v, ent = re => this._find("select", re), status = this._find("sensor", /(^|\.|_)status$/), map = this._config.map;
    const cm = ent(/cleaning_mode/), mi = ent(/mop_intensity/), mm = ent(/mop_mode/), sel = ent(/selected_map/), dry = this._find("switch", /mop_drying/), wm = this._waterMode();
    const q7 = this._isQ7();   // Q7: its status names differ, so wait on the vacuum itself being docked for 90 s
    const settled = q7 || !status ? `{{ is_state('${V}','docked') and (now() - states.${V}.last_changed).total_seconds() > 90 }}`
      : `{{ is_state('${V}','docked') and states('${status}') in ['charging','charging_complete','idle'] and (now() - states.${status}.last_changed).total_seconds() > 90 }}`;
    const seq = [{ alias: "Only if it's on its dock", if: [{ condition: "not", conditions: [{ condition: "state", entity_id: V, state: "docked" }] }],
      then: [{ action: "persistent_notification.create", data: { title: `${p.name} skipped`, message: `The robot wasn't on its dock ({{ states('${V}') }}), so "${p.name}" didn't run.`, notification_id: "mmb_vac_skipped" } },
        ...(this._config.notify ? [{ action: this._config.notify, data: { title: `${p.name} skipped`, message: `The robot wasn't on its dock, so "${p.name}" didn't run.` }, continue_on_error: true }] : []),
        { stop: "Not on the dock" }] }];
    if (map && sel) seq.push({ if: [{ condition: "not", conditions: [{ condition: "state", entity_id: sel, state: map }] }],
      then: [{ action: "select.select_option", target: { entity_id: sel }, data: { option: map }, continue_on_error: true }, { delay: "00:00:15" }] });
    p.steps.forEach((s, i) => {
      if (i) seq.push({ delay: "00:00:30" });
      if (cm) seq.push({ action: "select.select_option", target: { entity_id: cm }, data: { option: s.mode } });
      else if (wm && s.mode === "vacuum") seq.push({ action: "select.select_option", target: { entity_id: wm }, data: { option: "off" } });   // no cleaning_mode: vacuum only = mop water off
      if (s.mode !== "mop") seq.push({ action: "vacuum.set_fan_speed", target: { entity_id: V }, data: { fan_speed: s.fan } });
      if (s.mode !== "vacuum" && mi) seq.push({ action: "select.select_option", target: { entity_id: mi }, data: { option: s.water } });
      if (s.mode !== "vacuum" && mm && s.route) seq.push({ action: "select.select_option", target: { entity_id: mm }, data: { option: s.route } });
      for (let n = 0; n < (q7 ? s.passes : 1); n++) {   // Q7 has no repeat: run the step again for "Twice"
        if (n) seq.push({ delay: "00:00:30" });
        seq.push({ delay: "00:00:30" },
          { alias: `Step ${i + 1}: ${this._stepText(s)}${q7 && s.passes > 1 ? ` (pass ${n + 1})` : ""}`, action: "vacuum.send_command", target: { entity_id: V }, data: this._roomCmd(s.rooms, s.passes) },
          { wait_template: `{{ not is_state('${V}','docked') }}`, timeout: "00:02:00", continue_on_timeout: false },
          { wait_template: settled, timeout: "01:30:00", continue_on_timeout: false });
      }
    });
    if (!q7 && p.steps.some(s => s.mode !== "vacuum")) seq.push(...(dry ? [{ action: "switch.turn_on", target: { entity_id: dry }, continue_on_error: true }] : []),
      { action: "vacuum.send_command", target: { entity_id: V }, data: { command: "app_set_dryer_status", params: { status: 1 } }, continue_on_error: true });
    return { alias: `Robot: ${p.name}`, description: `Made by the Roborock Buddy Card's schedule. Edit it there. ${SCHED_TAG}${JSON.stringify(p)}`,
      mode: "single", max_exceeded: "silent", triggers: [{ trigger: "time", at: `${p.time}:00` }],
      conditions: p.days.length === 7 ? [] : [{ condition: "time", weekday: p.days }], actions: seq };
  },
};
Object.assign(RobotVacCard.prototype, SchedMixin);

if (!customElements.get("roborock-buddy-card")) customElements.define("roborock-buddy-card", RobotVacCard);
window.customCards = window.customCards || [];
if (!window.customCards.some(c => c.type === "roborock-buddy-card"))
  window.customCards.push({ type: "roborock-buddy-card", name: "Roborock Buddy Card", description: "Your robot and dock in a clean or cartoon look, battery and care, and a pop-up map for rooms, zones, walls and no-go zones, with a cleaning schedule", preview: false,
    documentationURL: "https://github.com/spikey1965/ha-roborock-buddy-card" });
console.info(`%c ROBOROCK-BUDDY-CARD %c ${ROBOROCK_BUDDY_VERSION} `, "background:#ffcc00;color:#0f1012;font-weight:700", "background:#0f1012;color:#ffcc00");
