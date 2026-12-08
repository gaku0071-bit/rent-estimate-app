(function (root, factory) {
  const policy = factory();
  if (typeof module === "object" && module.exports) module.exports = policy;
  else root.RealproCandidatePolicy = policy;
})(globalThis, function () {
  const fingerprint = room => JSON.stringify(["building","address","room","layout","area","rent","fee","status","availableDate"]
    .map(key => String(room?.[key] ?? "").normalize("NFKC").replace(/\s+/g," ").trim()));
  function prepare(data, expectedPages) {
    const pages = data?.realpro?.pageCaptures || [], source = data?.realpro?.rooms || [];
    const blocks = new Set(), warnings = new Set(), seenPages = new Set(), pageIds = new Map(), byId = new Map();
    const held = new Set((data?.realpro?.candidateHoldRoomIds || []).map(String));
    let pageRows = 0, query = null;
    if (!Number.isInteger(expectedPages) || expectedPages < 1 || expectedPages > 10000) blocks.add("UNKNOWN_PAGE_RANGE");
    if (!Array.isArray(pages) || !Array.isArray(source)) return { assessment: { canBuildCandidates:false, blockingCodes:["INVALID_DATA"], warningCodes:[] }, rooms:[], heldRoomIds:[] };
    for (const page of pages) {
      const n=Number(page?.pageNumber), ids=Array.isArray(page?.roomIds)?page.roomIds.map(String):[];
      if (!Number.isInteger(n)||n<1||n>expectedPages||seenPages.has(n)) blocks.add("INVALID_PAGES");
      seenPages.add(n);
      try {
        const url=new URL(page.url);
        if (!/^https?:$/.test(url.protocol)||Number(url.searchParams.get("page"))!==n-1) blocks.add("PAGE_URL_MISMATCH");
        url.searchParams.delete("page");url.searchParams.sort();
        const key=url.origin+url.pathname+"?"+url.searchParams.toString();
        if(query!==null&&query!==key) blocks.add("SEARCH_MISMATCH");query=key;
      }catch{blocks.add("PAGE_URL_MISMATCH");}
      if(page.listSort!=="addr:asc") blocks.add("SORT_MISMATCH");
      if(!Number.isInteger(page.roomCount)||page.roomCount<=0||page.roomCount!==ids.length
        ||page.roomRowCount!==page.roomCount||page.roomAnchorCount!==page.roomCount||ids.some(id=>!id.trim())) blocks.add("ROW_ID_MISMATCH");
      if(page.stopReason==="structured-capture-failed"||page.loginDetected) blocks.add("PAGE_READ_FAILED");
      pageRows+=Number(page.roomCount)||0;
      for(const id of ids) pageIds.set(id,(pageIds.get(id)||0)+1);
    }
    if(Number.isInteger(expectedPages)&&expectedPages>0&&expectedPages<=10000
      &&Array.from({length:expectedPages},(_,i)=>i+1).some(n=>!seenPages.has(n))) blocks.add("MISSING_PAGES");
    for(const room of source) {
      const id=String(room?.realproRoomId||room?.roomId||"").trim();
      if(!id||!pageIds.has(id)){blocks.add("ROW_ID_MISMATCH");continue;}
      if(byId.has(id)&&fingerprint(byId.get(id))!==fingerprint(room)) held.add(id);
      if(!byId.has(id))byId.set(id,room);
    }
    if([...pageIds.keys()].some(id=>!byId.has(id))) blocks.add("ROW_ID_MISMATCH");
    const duplicateCount=[...pageIds.values()].filter(count=>count>1).length;
    if(duplicateCount)warnings.add("DUPLICATE_IDS_DEDUPED");
    if(held.size)warnings.add("CONFLICTING_IDS_HELD");
    const totals=[...new Set(pages.map(p=>Number(p.summaryRooms)))].sort((a,b)=>a-b);
    if(!totals.length||totals.some(n=>!Number.isInteger(n)||n<=0))blocks.add("UNKNOWN_DISPLAY_TOTAL");
    if(totals.length>1)warnings.add("DISPLAY_TOTAL_CHANGED");
    const finalTotal=Number(pages.find(p=>p.pageNumber===expectedPages)?.summaryRooms)||null;
    const difference=finalTotal===null?null:finalTotal-byId.size;
    if(difference!==0)warnings.add("DISPLAY_COUNT_MISMATCH");
    if(pages.find(p=>p.pageNumber===expectedPages)?.stopReason!=="last-page-reached")warnings.add("LATEST_PAGE_RANGE_UNCONFIRMED");
    const rooms=[...byId].filter(([id])=>!held.has(id)).map(([,room])=>room);
    if(!rooms.length)blocks.add("NO_VERIFIED_ROOMS");
    const canBuildCandidates=blocks.size===0;
    return {rooms,heldRoomIds:[...held],assessment:{canBuildCandidates,
      fullCountReconciled:canBuildCandidates&&warnings.size===0,scope:canBuildCandidates&&warnings.size?"candidate-workset":"full-list",
      blockingCodes:[...blocks],warningCodes:[...warnings],expectedPages,capturedPages:seenPages.size,
      uniqueRooms:byId.size,candidateSourceRooms:rooms.length,heldRoomCount:held.size,duplicateRoomIdCount:duplicateCount,
      pageRows,displayedTotals:totals,finalDisplayedTotal:finalTotal,signedDisplayDifference:difference,
      missingRoomCount:null,fullInventoryProven:false}};
  }
  function detailObserved(room, capturedAt, ruleVersion, now=Date.now()) {
    const checked=Date.parse(room?.detailCheckedAt||""), listed=Date.parse(capturedAt||"");
    return ["取得OK","募集対象外"].includes(room?.detailCaptureStatus)&&room.detailRuleVersion===ruleVersion
      &&Number.isFinite(checked)&&Number.isFinite(listed)&&checked>=listed&&checked<=Number(now)+300000;
  }
  function detailReady(room, capturedAt, ruleVersion, now=Date.now()) {
    return detailObserved(room,capturedAt,ruleVersion,now)&&room.detailCaptureStatus==="取得OK"
      &&/空室|退去予定/.test(room.detailAvailabilityStatus||"")
      &&!/商談中|審査中|募集停止|募集終了|満室|成約|他決|定期借家/.test(room.detailAvailabilityStatus||"");
  }
  const resumeFields = ["realproRoomId", "building", "address", "room", "layout", "area", "rent", "fee", "status",
    "availableDate", "lastSeenSearchSession", "detailCheckedAt", "detailAvailabilityStatus", "detailCaptureStatus",
    "detailRuleVersion", "applicationCount", "applicationCountStatus", "adFee", "adFeeStatus", "webAd"];
  const resumeMaxAgeMs = 60 * 60 * 1000;

  function resumeContext(data) {
    const listedAt = data?.meta?.realproCapturedAt ?? data?.realpro?.capturedAt ?? data?.capturedAt ?? "";
    const criteria = data?.meta?.criteriaJson ?? data?.realpro?.criteriaJson;
    const session = data?.realpro?.chunkMeta?.searchSessionId ?? data?.meta?.realproSearchSessionId ?? "";
    if (!criteria || !Number.isFinite(Date.parse(listedAt))) return null;
    return [listedAt, criteria, session];
  }

  function canReuseDetail(room, context, ruleVersion, now=Date.now()) {
    if (!context || !room?.detailResumeProof || !detailObserved(room,context[0],ruleVersion,now)) return false;
    const checked = Date.parse(room.detailCheckedAt);
    const jstDay = time => new Date(time + 9 * 3600000).toISOString().slice(0,10);
    if (checked > now || now-checked > resumeMaxAgeMs || jstDay(checked) !== jstDay(now)
      || jstDay(Date.parse(context[0])) !== jstDay(now)) return false;
    if (JSON.stringify(room.detailResumeProof.context) !== JSON.stringify(context)
      || JSON.stringify(room.detailResumeProof.room) !== JSON.stringify(resumeFields.map(key=>room[key] ?? null))) return false;
    return detailReady(room,context[0],ruleVersion,now) && room.adFeeStatus === "確認済み"
      && Number.isInteger(room.applicationCount) && room.applicationCount >= 0
      && ["API確認","本文確認"].includes(room.applicationCountStatus);
  }

  function applyDetailDelta(data, baseRevision, delta) {
    if (!baseRevision || delta?.base !== baseRevision || !/^[a-f0-9]{64}$/.test(delta.revision || "")
      || !Array.isArray(data?.realpro?.rooms) || !Array.isArray(delta.rooms)) return null;
    const id = room => String(room?.realproRoomId ?? room?.roomId ?? "");
    const patches = new Map(delta.rooms.map(room=>[id(room),room]));
    const currentIds = new Set(data.realpro.rooms.map(id));
    if (patches.size !== delta.rooms.length || currentIds.size !== data.realpro.rooms.length
      || currentIds.has("") || [...patches.keys()].some(key=>!currentIds.has(key))) return null;
    return {...data,realpro:{...data.realpro,rooms:data.realpro.rooms.map(room=>patches.get(id(room)) ?? room)}};
  }
  return {prepare,detailReady,detailObserved,resumeContext,canReuseDetail,applyDetailDelta};
});
