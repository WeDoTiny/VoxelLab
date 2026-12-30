import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
registerHooks({resolve(specifier,ctx,next){if(specifier.startsWith('.')&&ctx.parentURL){let u=new URL(specifier,ctx.parentURL);if(!existsSync(fileURLToPath(u))&&existsSync(fileURLToPath(new URL(u.href+'.ts'))))return next(u.href+'.ts',ctx);}return next(specifier,ctx);}});
const m=await import('../src/services/voxelEngine.ts');
const {isValidConfig,isValidSnapshots,isValidCustomArchs}=await import('../src/services/persistedState.ts');
const {DEFAULT_CONFIG,DEFAULT_CUSTOM_ARCHITECTURES}=await import('../src/constants.ts');
const structures=['flat_array','chunk_grid','svo','brickmap','svdag','sparse_hash','vdb_tree'];
const codecs=['none','rle','palette','morton_rle','delta_rle','lz77','bitplane_rle'];
const cases=['alpine','caves','archipelago','architecture'].map(p=>[p,m.generateVoxelVolume(p,16,42)]);
function volume(size,data){return {size,totalCount:size**3,solidCount:data.filter(x=>x!==0).length,data,genMs:0};}
for (const [name,fn] of [['empty',()=>0],['solid',()=>1],['checker',(i)=>((i%16+Math.floor(i/16)%16+Math.floor(i/256))%2)],['all-materials',i=>i%12]])cases.push([name,volume(16,Uint8Array.from({length:4096},(_,i)=>fn(i)))]);
const rows=[];
for(const [scene,v] of cases)for(const bitDepth of [8,16,32]){
 for(const type of structures){let r=m.analyzeDataStructure(v,type,bitDepth,false,1);rows.push({scene,bitDepth,type,category:'storage',passed:r.losslessVerified&&r.mismatchedVoxels===0,mismatches:r.mismatchedVoxels});}
 for(const type of codecs){let r=m.analyzeCompression(v,type,bitDepth,1);rows.push({scene,bitDepth,type,category:'compression',passed:r.losslessVerified&&r.mismatchedVoxels===0,mismatches:r.mismatchedVoxels});}
}
for(const size of [16,24,32]){
 const v=volume(size,Uint8Array.from({length:size**3},(_,i)=>((i%size)%8+8*(Math.floor(i/size)%size%8)+64*(Math.floor(i/(size**2))%8))%256));
 for(const type of codecs){const r=m.analyzeCompression(v,type,8,1);rows.push({category:'256-symbol',size,type,passed:r.losslessVerified&&r.mismatchedVoxels===0,mismatches:r.mismatchedVoxels});}
}
for(const [scene,triangles,setup] of [
 ['corner',12,a=>a[0]=1],['interior',12,a=>a[8+8*16+8*256]=1],['solid',3072,a=>a.fill(1)]
])for(const type of ['surface_nets','dual_contouring']){
 const data=new Uint8Array(4096);setup(data);
 const r=m.buildVoxelMesh(volume(16,data),type,'material',0,100);
 const edgeCounts=new Map();
 for(let i=0;i<r.indices.length;i+=3){const t=r.indices.subarray(i,i+3);for(let j=0;j<3;j++){const [x,y]=[t[j],t[(j+1)%3]].sort((a,b)=>a-b);const k=x+':'+y;edgeCounts.set(k,(edgeCounts.get(k)||0)+1);}}
 const badEdges=[...edgeCounts.values()].filter(c=>c!==2).length;
 rows.push({category:'mesh',scene,type,triangles:r.triangles,badEdges,passed:r.triangles===triangles&&badEdges===0&&[r.positions,r.normals,r.colors].every(a=>a.every(Number.isFinite))&&r.indices.every(i=>i<r.vertices)});
}
for(const [key,value] of [['resolution',1e7],['resolution',NaN],['preset','toString'],['dataStructure','__proto__'],['bitDepth',64],['viewRadius',100],['ioBandwidthMBs',-1],['seed',Infinity],['sliceY',-5],['activeTab','unknown'],['wireframe','true']])
 rows.push({category:'config rejection',key,passed:!isValidConfig({...DEFAULT_CONFIG,[key]:value})});
rows.push({category:'valid config',passed:isValidConfig(DEFAULT_CONFIG)});
rows.push({category:'valid architecture',passed:isValidCustomArchs(DEFAULT_CUSTOM_ARCHITECTURES)});
rows.push({category:'unsafe architecture',passed:!isValidCustomArchs([{...DEFAULT_CUSTOM_ARCHITECTURES[0],blockSize:10000}])});
rows.push({category:'unsafe snapshot',passed:!isValidSnapshots([{id:'x',triangles:2,losslessVerified:true,decodeMs:1}])});
const research=await import('../src/services/voxelResearchLab.ts');
const audit=research.runFullValidationAudit(m.generateVoxelVolume('alpine',16,42),'alpine',42,8,'sand_gravity');
for(const c of audit.checks)rows.push({category:'built-in lab audit',id:c.id,name:c.name,passed:c.passed});
const report={node:process.version,scope:'CPU fixture verification; timing and nominal bit depths are not physical GPU/16-bit/32-bit verification',total:rows.length,passed:rows.filter(r=>r.passed).length,failed:rows.filter(r=>!r.passed),rows};
console.log(JSON.stringify(report,null,2));
assert.equal(report.failed.length,0);
