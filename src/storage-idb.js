// No fallback on quota, I/O, abort or validation errors. Only an unsupported
// options argument while creating a transaction falls back to default durability.
export function writeTransaction(db,stores,owner){
  try{
    const tx=db.transaction(stores,'readwrite',{durability:'strict'});
    if(owner)owner.durability=tx.durability==='strict'?'strict':'default';
    return tx;
  }catch{
    const tx=db.transaction(stores,'readwrite');if(owner)owner.durability='default';return tx;
  }
}
export function readValue(db,store,key){
  return new Promise((resolve,reject)=>{
    let tx,req,result,settled=false;
    const done=(ok,val)=>{if(settled)return;settled=true;ok?resolve(val):reject(val);};
    try{tx=db.transaction(store);req=tx.objectStore(store).get(key);}
    catch{return done(false,Error('资料记录读取失败。'));}
    req.onsuccess=()=>{result=req.result;};
    req.onerror=e=>{e?.preventDefault?.();e?.stopPropagation?.();done(false,Error('资料记录读取失败。'));};
    tx.oncomplete=()=>done(true,result);
    tx.onerror=tx.onabort=()=>done(false,Error('资料记录读取失败。'));
  });
}
export function deleteValue(db,store,key){
  return new Promise(resolve=>{
    try{
      const tx=db.transaction(store,'readwrite'),req=tx.objectStore(store).delete(key);
      req.onerror=e=>{e?.preventDefault?.();e?.stopPropagation?.();};
      tx.oncomplete=tx.onerror=tx.onabort=()=>resolve();
    }catch{resolve();}
  });
}
export function storeKeys(db,store){
  return new Promise(resolve=>{
    let settled=false;
    const done=val=>{if(settled)return;settled=true;resolve(Array.isArray(val)?val:[]);};
    const fallback=()=>{
      try{
        const tx=db.transaction(store),keys=[],req=tx.objectStore(store).openKeyCursor();
        req.onsuccess=()=>{const c=req.result;if(c){keys.push(c.key);c.continue();}};
        req.onerror=e=>{e?.preventDefault?.();e?.stopPropagation?.();};
        tx.oncomplete=tx.onerror=tx.onabort=()=>done(keys);
      }catch{done([]);}
    };
    try{
      const tx=db.transaction(store),req=tx.objectStore(store).getAllKeys();let result;
      req.onsuccess=()=>{result=req.result;};
      req.onerror=e=>{e?.preventDefault?.();e?.stopPropagation?.();fallback();};
      tx.oncomplete=()=>done(result);
      tx.onerror=tx.onabort=()=>fallback();
    }catch{fallback();}
  });
}
function readValuesChunk(db,store,chunk){
  return new Promise((resolve,reject)=>{
    let tx,table,settled=false;
    const rows=new Map(),failed=[];
    const done=(ok,val)=>{if(settled)return;settled=true;ok?resolve(val):reject(val);};
    try{
      tx=db.transaction(store);table=tx.objectStore(store);
      for(const [id,key] of chunk){
        const request=table.get(key);
        request.onsuccess=()=>{if(request.result!==undefined)rows.set(id,request.result);};
        request.onerror=e=>{e?.preventDefault?.();e?.stopPropagation?.();failed.push([id,key]);};
      }
    }catch{return done(false,Error('资料记录读取失败。'));}
    tx.oncomplete=()=>done(true,{rows,failed});
    tx.onerror=tx.onabort=()=>done(false,Error('资料记录读取失败。'));
  });
}
export async function readValues(db,store,keys){
  const list=[...keys];
  if(!list.length)return new Map();
  const rows=new Map(),chunkSize=64;
  for(let i=0;i<list.length;i+=chunkSize){
    const chunk=list.slice(i,i+chunkSize);
    try{
      const {rows:part,failed}=await readValuesChunk(db,store,chunk);
      for(const [k,v] of part)rows.set(k,v);
      for(const [id,key] of failed){
        try{const val=await readValue(db,store,key);if(val!==undefined)rows.set(id,val);}catch{}
      }
    }catch{
      for(const [id,key] of chunk){
        try{const val=await readValue(db,store,key);if(val!==undefined)rows.set(id,val);}catch{/* Decoded record check handles missing nodes. */}
      }
    }
  }
  return rows;
}
export function completeTransaction(tx){
  return new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=tx.onabort=()=>reject(Error('保存失败，原有效版本仍保留。'));});
}
