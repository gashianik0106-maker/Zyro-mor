'use strict';

// Generated Kingmor register-machine runtime. Only operations used by this
// image are emitted. Opcode IDs and the balanced dispatch tree vary per build.
const { ARITY, JUMP } = require('./kingmor-register');
const operators = {
  ADD: '+',
  SUB: '-',
  MUL: '*',
  DIV: '/',
  MOD: '%',
  POW: '^',
  CONCAT: '..',
  EQ: '==',
  LT: '<',
  LE: '<=',
  GT: '>',
  GE: '>=',
};
// The result count is a compile-time operand of the call instruction. The
// specialized fixed-arity call opcodes carry it in kmB instead of kmC (their
// argument shape is in the opcode name), so it is a parameter here.
function callResults(expression, count = 'kmC') {
  return `
if ${count}==0 then ${expression}
elseif ${count}==1 then kmR[kmA]=${expression}
elseif ${count}==2 then kmR[kmA],kmR[kmA+1]=${expression}
elseif ${count}==3 then kmR[kmA],kmR[kmA+1],kmR[kmA+2]=${expression}
elseif ${count}==4 then kmR[kmA],kmR[kmA+1],kmR[kmA+2],kmR[kmA+3]=${expression}
else
 local kmValues=kmPack(${expression})
 if ${count}==255 then kmR[kmA]=kmValues else for kmI=1,${count} do kmR[kmA+kmI-1]=kmValues[kmI] end end
end`;
}
// Common iterators return one to four values. Keep those in invocation-local
// scalars, not a fresh pack table on every iteration (including the final nil).
// Captured mutable iteration bindings still get their own fresh cells.
function iteratorResults() {
  const values = ['kmV1', 'kmV2', 'kmV3', 'kmV4'];
  return `local ${values.join(',')}=kmR[kmA](kmR[kmA+1],kmR[kmA+2])
 ${values.map((value, i) => {
   const store = `if kmC~=0 and kmByte(kmMask,${i+1})==1 then kmR[kmA+${i+3}]={v=${value}} else kmR[kmA+${i+3}]=${value} end`;
   // Do not overwrite adjacent live registers when fewer results are wanted.
   return i ? `if kmB>=${i+1} then ${store} end` : store;
 }).join('\n ')}
 if kmV1~=nil then kmR[kmA+2]=kmV1 kmPC=kmD end`;
}
const handlers = {
  K: 'kmR[kmA]=kmK[kmB]',
  NIL: 'kmR[kmA]=nil',
  BOOL: 'kmR[kmA]=kmB~=0',
  MOVE: 'kmR[kmA]=kmR[kmB]',
  GLOBAL: 'kmR[kmA]=(kmGetenv and kmGetenv(1) or kmEnv)[kmK[kmB]]',
  SETGLOBAL: '(kmGetenv and kmGetenv(1) or kmEnv)[kmK[kmA]]=kmR[kmB]',
  UP: 'kmR[kmA]=kmUp[kmB].v',
  VALUEUP: 'kmR[kmA]=kmUp[kmB]',
  SETUP: 'kmUp[kmA].v=kmR[kmB]',
  CELLGET: 'kmR[kmA]=kmR[kmB].v',
  CELLSET: 'kmR[kmA].v=kmR[kmB]',
  NEW: 'kmR[kmA]={}',
  BOX: 'kmR[kmA]={v=kmR[kmA]}',
  INDEX: 'kmR[kmA]=kmR[kmB][kmR[kmC]]',
  STORE: 'kmR[kmA][kmR[kmB]]=kmR[kmC]',
  LIST: 'local kmTable=kmR[kmA] for kmI=1,kmC do kmTable[kmB+kmI-1]=kmR[kmD+kmI-1] end',
  LISTOPEN: `local kmTable,kmTail=kmR[kmA],kmR[kmE]
 for kmI=1,kmC do kmTable[kmB+kmI-1]=kmR[kmD+kmI-1] end
 for kmI=1,kmTail.n do kmTable[kmB+kmC+kmI-1]=kmTail[kmI] end`,
  METHOD:
    'local kmObject=kmR[kmB] kmR[kmA]=kmObject[kmK[kmC]] kmR[kmA+1]=kmObject',
  IDIV: 'kmR[kmA]=kmFloor(kmR[kmB]/kmR[kmC])',
  NEG: 'kmR[kmA]=-kmR[kmB]',
  NOT: 'kmR[kmA]=not kmR[kmB]',
  LEN: 'kmR[kmA]=#kmR[kmB]',
  JUMP: 'kmPC=kmA',
  FALSE: 'if not kmR[kmA] then kmPC=kmB end',
  TRUE: 'if kmR[kmA] then kmPC=kmB end',
  CALL:
    'local kmFn=kmR[kmA]\n' + callResults('kmFn(kmUnpack(kmR,kmA+1,kmA+kmB))'),
  CALLOPEN: `local kmTail,kmFn=kmR[kmD],kmR[kmA]
 for kmI=1,kmTail.n do kmR[kmA+kmB+kmI]=kmTail[kmI] end
 ${callResults('kmFn(kmUnpack(kmR,kmA+1,kmA+kmB+kmTail.n))')}`,
  // Fixed argument shapes unpack registers directly: no table.unpack and no
  // table.pack on the call path. These are the shapes hot code is full of.
  CALL0: 'local kmFn=kmR[kmA]\n' + callResults('kmFn()', 'kmB'),
  CALL1: 'local kmFn=kmR[kmA]\n' + callResults('kmFn(kmR[kmA+1])', 'kmB'),
  CALL2:
    'local kmFn=kmR[kmA]\n' +
    callResults('kmFn(kmR[kmA+1],kmR[kmA+2])', 'kmB'),
  CALL3:
    'local kmFn=kmR[kmA]\n' +
    callResults('kmFn(kmR[kmA+1],kmR[kmA+2],kmR[kmA+3])', 'kmB'),
  CALL4:
    'local kmFn=kmR[kmA]\n' +
    callResults('kmFn(kmR[kmA+1],kmR[kmA+2],kmR[kmA+3],kmR[kmA+4])', 'kmB'),
  RETURN: 'if kmB==0 then return end return kmUnpack(kmR,kmA,kmA+kmB-1)',
  // Zero, one and two fixed returns, the shapes closures actually return
  // with, skip table.unpack entirely.
  RETURN0: 'return',
  RETURN1: 'return kmR[kmA]',
  RETURN2: 'return kmR[kmA],kmR[kmA+1]',
  RETURNOPEN: `local kmTail=kmR[kmC]
 for kmI=1,kmTail.n do kmR[kmA+kmB+kmI-1]=kmTail[kmI] end
 return kmUnpack(kmR,kmA,kmA+kmB+kmTail.n-1)`,
  TAIL: 'local kmFn=kmR[kmA] return kmFn(kmUnpack(kmR,kmA+1,kmA+kmB))',
  // Fixed-shape tail calls unpack registers directly.
  TAIL0: 'local kmFn=kmR[kmA] return kmFn()',
  TAIL1: 'local kmFn=kmR[kmA] return kmFn(kmR[kmA+1])',
  TAIL2: 'local kmFn=kmR[kmA] return kmFn(kmR[kmA+1],kmR[kmA+2])',
  TAILOPEN: `local kmTail,kmFn=kmR[kmC],kmR[kmA]
 for kmI=1,kmTail.n do kmR[kmA+kmB+kmI]=kmTail[kmI] end
 return kmFn(kmUnpack(kmR,kmA+1,kmA+kmB+kmTail.n))`,
  CLOSURE: `local kmChild,kmCaptured=kmP.protos[kmB],nil
 local kmCount=#kmChild.updefs
 if kmCount>0 then
  kmCaptured={}
  for kmI=1,kmCount do
   local kmDef=kmChild.updefs[kmI]
   if kmDef%2==1 then kmCaptured[kmI]=kmR[(kmDef-1)/2+1] else kmCaptured[kmI]=kmUp[kmDef/2+1] end
  end
 end
 kmR[kmA]=kmMake(kmChild,kmCaptured,kmGetenv and kmGetenv(1) or kmEnv,kmCount>0)`,
  VARARG:
    'if kmB==0 then kmR[kmA]=kmVarargs else for kmI=1,kmB do kmR[kmA+kmI-1]=kmVarargs and kmVarargs[kmI] end end',
  FOR: `local kmInit,kmLimit,kmStep=kmNumber(kmR[kmC]),kmNumber(kmR[kmC+1]),kmNumber(kmR[kmC+2])
 if not kmInit or not kmLimit or not kmStep then kmError("invalid numeric for bounds",0) end
 kmR[kmA+1],kmR[kmA+2],kmR[kmA+3]=kmInit,kmLimit,kmStep
 if (kmStep>0 and kmInit<=kmLimit) or (kmStep<=0 and kmInit>=kmLimit) then
  if kmD==1 then kmR[kmA]={v=kmInit} else kmR[kmA]=kmInit end
 else kmPC=kmB end`,
  NEXTFOR: `local kmStep,kmLimit=kmR[kmA+3],kmR[kmA+2]
 local kmValue=kmR[kmA+1]+kmStep
 if (kmStep>0 and kmValue<=kmLimit) or (kmStep<=0 and kmValue>=kmLimit) then
  kmR[kmA+1]=kmValue
  if kmC==1 then kmR[kmA]={v=kmValue} else kmR[kmA]=kmValue end
  kmPC=kmB
 end`,
  ITERPREP: `local kmFn=kmR[kmA] local kmKind=kmType(kmFn)
 if kmKind=="table" or kmKind=="userdata" then
  local kmMeta=kmGetmeta(kmFn)
  if kmMeta~=nil and kmRawmeta and (kmType(kmMeta)~="table" or (kmRawget(kmMeta,"__iter")==nil and kmRawget(kmMeta,"__call")==nil)) then local kmOk,kmValue=kmCall(kmRawmeta,kmFn) if kmOk and kmType(kmValue)=="table" then kmMeta=kmValue end end
  local kmIter
  if kmType(kmMeta)=="table" then kmIter=kmRawget(kmMeta,"__iter") end
  if kmIter~=nil then kmR[kmA],kmR[kmA+1],kmR[kmA+2]=kmIter(kmFn)
  elseif kmKind=="table" and not (kmType(kmMeta)=="table" and kmRawget(kmMeta,"__call")~=nil) then kmR[kmA],kmR[kmA+1],kmR[kmA+2]=kmNext,kmFn,nil end
 end`,
  ITER: `local kmMask=kmK[kmC]
 if kmB<=4 then
  ${iteratorResults()}
 else
  local kmValues=kmPack(kmR[kmA](kmR[kmA+1],kmR[kmA+2]))
  for kmI=1,kmB do
   if kmC~=0 and kmByte(kmMask,kmI)==1 then kmR[kmA+2+kmI]={v=kmValues[kmI]} else kmR[kmA+2+kmI]=kmValues[kmI] end
  end
  if kmValues[1]~=nil then kmR[kmA+2]=kmValues[1] kmPC=kmD end
 end`,
};
for (const [name, op] of Object.entries(operators))
  handlers[name] = `kmR[kmA]=kmR[kmB] ${op} kmR[kmC]`;

module.exports = function runtime(opcodes, { native = true, layout = null } = {}) {
  const ops = Object.keys(opcodes),
    entries = ops
      .map((name) => ({ id: opcodes[name], body: handlers[name] }))
      .sort((a, b) => a.id - b.id);
  if (
    !entries.length ||
    entries.some(
      (e) => !e.body || !Number.isSafeInteger(e.id) || e.id < 1 || e.id > 127,
    ) ||
    new Set(entries.map((e) => e.id)).size !== entries.length
  )
    throw Error('Kingmor: invalid opcode map');
  const stride = 1 + Math.max(...ops.map((name) => ARITY[name]));
  const fields = ['kmOp', 'kmA', 'kmB', 'kmC', 'kmD', 'kmE'].slice(0, stride);
  const tree = (list) => {
    if (list.length === 1)
      return `if kmOp==${list[0].id} then\n${list[0].body}\nelse kmError("[Kingmor] Invalid instruction",0) end`;
    const mid = list.length >> 1;
    return `if kmOp<${list[mid].id} then\n${tree(list.slice(0, mid))}\nelse\n${tree(list.slice(mid))}\nend`;
  };
  return String.raw`local function kmCreate(kmImage,kmGlobal)
 local kmType,kmCall,kmError,kmSelect=type,pcall,error,select
 local kmUnpack,kmFloor,kmNumber=table.unpack or unpack,math.floor,tonumber
 local kmByte,kmSub=string.byte,string.sub
 local kmGetenv=kmType(getfenv)=="function" and getfenv
 local kmSetenv=kmType(setfenv)=="function" and setfenv
 local kmGetmeta,kmRawget,kmNext=getmetatable,rawget,next
 local kmRawmeta=(kmType(getrawmetatable)=="function" and getrawmetatable) or (kmType(debug)=="table" and kmType(debug.getmetatable)=="function" and debug.getmetatable)
 local function kmPack(...) return {n=kmSelect('#',...),...} end
 ${
   native
     ? String.raw`local kmNativeCore={kmGetenv,kmSetenv,kmFloor,kmNumber,kmError,kmType,kmRawget,kmNext,kmGetmeta,kmRawmeta,kmCall,kmSelect}
 local kmLoad=(kmType(loadstring)=="function" and loadstring) or (kmType(load)=="function" and load)
 local kmFactories,kmTexts,kmPool={},{},{}
 local kmWarn=kmType(warn)=="function" and warn
 local kmWarned=false
 local function kmSlowFallback()
  if not kmWarned then
   kmWarned=true
   if kmWarn then kmCall(kmWarn,"[Kingmor] Slow compatibility fallback: native compiler unavailable or rejected") end
  end
 end`
     : 'local kmPool={}'
 }
 if kmSub(kmImage,1,4)~="${layout ? 'KMR2' : 'KMR1'}" then kmError("[Kingmor] Invalid image",0) end
 local kmAt=5
 local function kmRead()
  local kmValue=kmByte(kmImage,kmAt) kmAt=kmAt+1
  if kmValue==nil then kmError("[Kingmor] Truncated image",0) end
  return kmValue
 end
 local function kmInt()
  local kmValue,kmScale=0,1
  for kmI=1,8 do local kmB=kmRead() kmValue=kmValue+(kmB%128)*kmScale if kmValue>9007199254740991 then break end if kmB<128 then return kmValue end kmScale=kmScale*128 end
  kmError("[Kingmor] Invalid image number",0)
 end
 local function kmSize()
  local kmValue=kmInt()
  if kmValue>#kmImage-kmAt+1 then kmError("[Kingmor] Invalid image count",0) end
  return kmValue
 end
 local function kmString()
  local kmLength=kmInt() if kmAt+kmLength-1>#kmImage then kmError("[Kingmor] Truncated image",0) end
  local kmValue=kmSub(kmImage,kmAt,kmAt+kmLength-1) kmAt=kmAt+kmLength return kmValue
 end
 local kmCount=kmSize()
 ${
   native
     ? String.raw`for kmI=1,kmCount do kmTexts[kmI]=kmString() end
 local function kmFactoryFor(kmIndex)
  local kmFactory=kmFactories[kmIndex]
  if kmFactory==nil then
   kmFactory=false
   local kmText=kmTexts[kmIndex] kmTexts[kmIndex]=nil
   if kmLoad and kmText then
    local kmOk,kmChunk=kmCall(kmLoad,kmText)
    if kmOk and kmType(kmChunk)=="function" then
     local kmReady,kmValue=kmCall(kmChunk)
     if kmReady and kmType(kmValue)=="function" then kmFactory=kmValue end
    end
   end
   kmFactories[kmIndex]=kmFactory
   if kmIndex>0 and not kmFactory then kmSlowFallback() end
  end
  return kmFactory
 end`
     : 'if kmCount~=0 then kmError("[Kingmor] Invalid native image",0) end'
 }
 kmCount=kmSize()
 for kmI=1,kmCount do
  local kmTag=kmRead()
  if kmTag==1 then kmPool[kmI]=false elseif kmTag==2 then kmPool[kmI]=true
  elseif kmTag==3 then kmPool[kmI]=kmNumber(kmString())
  elseif kmTag==4 then kmPool[kmI]=kmString()
  elseif kmTag==5 then
   if kmType(integer)~="table" or kmType(integer.fromstring)~="function" then kmError("[Kingmor] executor does not support Luau integer literals",0) end
   kmPool[kmI]=integer.fromstring(kmString())
  elseif kmTag~=0 then kmError("[Kingmor] Invalid constant",0) end
 end
 local kmWidths={${ops.map((name) => `[${opcodes[name]}]=${ARITY[name]}`).join(',')}}
 local kmJumps={${ops
   .filter((name) => JUMP[name])
   .map((name) => `[${opcodes[name]}]=${JUMP[name]}`)
   .join(',')}}
 ${layout ? `local kmOrders={${[1,2,3,4,5].map(width => '{'+layout.order.filter(slot => slot <= width).join(',')+'}').join(',')}}` : ''}
 local function kmReadCode(kmValue,kmCount,kmKeep,kmLane)
  local kmCode=kmKeep and {} or nil
  for kmI=1,kmCount do
   local kmBase=(kmI-1)*${stride}+1 local kmOp=kmValue()
   ${layout ? `if kmOp<1 or kmOp>127 then kmError("[Kingmor] Invalid opcode lane",0) end
   local kmEncoded=kmOp kmOp=(kmOp-1-kmLane)%127+1 kmLane=(kmLane*73+kmEncoded)%127` : ''}
   local kmWidth=kmWidths[kmOp]
   if not kmWidth then kmError("[Kingmor] Invalid opcode",0) end
   if kmKeep then
    kmCode[kmBase]=kmOp
    ${layout ? `for kmJ=1,${stride - 1} do kmCode[kmBase+kmJ]=0 end
    local kmOrder=kmOrders[kmWidth]
    for kmJ=1,kmWidth do kmCode[kmBase+kmOrder[kmJ]]=kmValue() end` : `for kmJ=1,${stride - 1} do kmCode[kmBase+kmJ]=kmJ<=kmWidth and kmValue() or 0 end`}
    local kmJump=kmJumps[kmOp] if kmJump then kmCode[kmBase+kmJump]=(kmCode[kmBase+kmJump]-1)*${stride}+1 end
   else for kmJ=1,kmWidth do kmValue() end end
  end
  return kmCode
 end
 ${
   native || layout
     ? String.raw`local function kmRestoreCode(kmP)
  local kmRaw,kmPos=kmP.codeRaw,1
  local function kmValue()
   local kmN,kmScale=0,1
   for kmI=1,8 do
    local kmB=kmByte(kmRaw,kmPos) kmPos=kmPos+1
    if not kmB then kmError("[Kingmor] Truncated fallback",0) end
    kmN=kmN+(kmB%128)*kmScale
    if kmN>9007199254740991 then break end
    if kmB<128 then return kmN end kmScale=kmScale*128
   end
   kmError("[Kingmor] Invalid fallback number",0)
  end
  local kmCount=kmValue()
  if kmCount>#kmRaw-kmPos+1 then kmError("[Kingmor] Invalid fallback count",0) end
  ${layout ? 'local kmLane=kmValue() if kmLane<1 or kmLane>126 then kmError("[Kingmor] Invalid prototype lane",0) end' : ''}
  kmP.code=kmReadCode(kmValue,kmCount,true${layout ? ',kmLane' : ''})
  if kmPos~=#kmRaw+1 then kmError("[Kingmor] Invalid fallback length",0) end
  kmP.codeRaw=nil
 end`
     : ''
 }
 local function kmProto(kmDepth)
  if kmDepth>200 then kmError("[Kingmor] Invalid prototype depth",0) end
  local kmP={native=kmInt(),nparams=kmInt(),isVararg=kmRead()==1,maxRegs=kmInt(),consts={},updefs={},protos={}}
  for kmI=1,kmSize() do kmP.consts[kmI]=kmPool[kmInt()] end
  for kmI=1,kmSize() do kmP.updefs[kmI]=kmInt() end
  ${layout ? `kmP.codeRaw=kmString()
  ${native ? 'if not kmLoad or not kmTexts[kmP.native] then kmRestoreCode(kmP) end' : 'kmRestoreCode(kmP)'}` : `
  ${native ? 'local kmStart=kmAt local kmKeep=not (kmLoad and kmTexts[kmP.native])' : 'local kmKeep=true'}
  local kmInstructions=kmSize()
  kmP.code=kmReadCode(kmInt,kmInstructions,kmKeep)
  ${native ? 'if not kmKeep then kmP.codeRaw=kmSub(kmImage,kmStart,kmAt-1) end' : ''}`}
  for kmI=1,kmSize() do kmP.protos[kmI]=kmProto(kmDepth+1) end
  return kmP
 end
 local kmPrograms={}
 for kmI=1,kmSize() do local kmRequired=kmRead()==1 kmPrograms[kmI]={proto=kmProto(1),required=kmRequired} end
 if kmAt~=#kmImage+1 then kmError("[Kingmor] Invalid image length",0) end
 kmImage,kmPool=nil,nil
 local kmMake
 -- Native parents pass the first capture plus a scalar tail. Interpreted
 -- parents pass a vector; updefs, not #vector, bounds unpacking across nils.
 -- Only an actual native->VM fallback materializes its vector.
 kmMake=function(kmP,kmUp,kmEnv,kmPacked,...)
  kmEnv=kmEnv or kmGlobal
  ${
    native
      ? String.raw`local kmFactory=kmFactoryFor(kmP.native)
  if kmFactory then
   local kmOk,kmFn
   if kmPacked then
    kmOk,kmFn=kmCall(kmFactory,${(layout?.abi || [0,1,2,3,4]).map(i => ['kmP','kmUp[1]','kmEnv','kmMake','kmNativeCore'][i]).join(',')},kmUnpack(kmUp,2,#kmP.updefs))
   else
    kmOk,kmFn=kmCall(kmFactory,${(layout?.abi || [0,1,2,3,4]).map(i => ['kmP','kmUp','kmEnv','kmMake','kmNativeCore'][i]).join(',')},...)
   end
   if kmOk and kmType(kmFn)=="function" then kmP.code=nil return kmFn end
   kmSlowFallback()
   kmP.native=0
  end
  if not kmP.code and kmP.codeRaw then kmRestoreCode(kmP) end`
      : ''
  }
  if not kmPacked and #kmP.updefs>0 then kmUp={kmUp,...} end
  local kmCode,kmK=kmP.code,kmP.consts
  if not kmCode then kmError("[Kingmor] Native closure unavailable",0) end
  local kmClosure=function(...)
   local kmR={...}
   ${
     ops.includes('VARARG')
       ? String.raw`local kmVarargs
   if kmP.isVararg then
    local kmN=kmSelect('#',...)-kmP.nparams if kmN<0 then kmN=0 end
    kmVarargs={n=kmN} for kmI=1,kmN do kmVarargs[kmI]=kmR[kmP.nparams+kmI] end
   end`
       : ''
   }
   local kmPC=1
   while true do
    local ${fields.join(',')}=${fields.map((_, i) => `kmCode[kmPC${i ? '+' + i : ''}]`).join(',')}
    kmPC=kmPC+${stride}
    ${tree(entries)}
   end
  end
  if kmSetenv then kmSetenv(kmClosure,kmEnv) end
  return kmClosure
 end
 return function(...)
  for kmI=1,#kmPrograms-1 do local kmP=kmPrograms[kmI] local kmOk=kmMake(kmP.proto,nil)() if kmP.required and not kmOk then return end end
  return kmMake(kmPrograms[#kmPrograms].proto,nil,kmGlobal)(...)
 end
end`;
};
