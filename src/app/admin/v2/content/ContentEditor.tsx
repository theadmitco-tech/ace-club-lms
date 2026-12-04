'use client';
import { courseReadmePosition } from '@/lib/v2CourseReadmes';
import { useId, useRef, useState } from 'react';
import { Button, Menu, MenuItem, MenuTrigger, Popover } from 'react-aria-components';
import { CONTENT_PLACEMENTS, validContentDocument, type ContentDocument, type ContentItem, type ContentScope, type ContentWorkspace, type CourseDraftSessions } from '@/lib/v2ContentPublishing';
import { isV2ContentUrl, V2_SESSION_CONTENT_LABELS } from '@/lib/v2Templates';
import { useAdminDraftGuard } from '@/components/AdminDraftNavigation';
import { createClient } from '@/utils/supabase/client';
import { CONTENT_BUCKET, CONTENT_UPLOAD_LIMIT, CONTENT_MIME, contentAssetExtension } from '@/lib/v2ContentAssets';
import CourseResourceBrowser from './CourseResourceBrowser';
import PlacementEditor from './PlacementEditor';
import { WorksheetQuestionCount } from './WorksheetQuestionCount';
import { v2ReadingPageId } from '@/lib/v2ReadingPreview';
import styles from './content.module.css';
const empty=():ContentDocument=>({title:'',kind:'preSessionReads',url:'',targets:[]});
class RequestError extends Error { constructor(message:string,readonly status:number){super(message);} }
async function operation(action:string,input:Record<string,unknown>) {
  const response=await fetch('/api/admin/v2/content',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,input})});
  const value=await response.json();if(!response.ok)throw new RequestError(value.error||'The action could not be confirmed.',response.status);return value;
}
export default function ContentEditor({initial,initialItemId,drafts={}}:{initial:ContentWorkspace;initialItemId?:string;drafts?:CourseDraftSessions}) {
  const initialItem=initial.items.find(item=>item.id===initialItemId&&!item.deleted)??null;
  const [workspace,setWorkspace]=useState(initial),[selected,setSelected]=useState<ContentItem|null>(initialItem),[document,setDocument]=useState<ContentDocument>(()=>initialItem?structuredClone(initialItem.document):empty());
  const [location,setLocation]=useState({courseId:'',sessionId:'',subject:'quant'});
  const [screen,setScreen]=useState<'browse'|'edit'|'review'|'done'>(initialItem?'edit':'browse');
  const [dirty,setDirty]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(''),[scope,setScope]=useState<ContentScope|null>(null);
  const [conflict,setConflict]=useState(false),[latest,setLatest]=useState<ContentWorkspace|null>(null),[sourceMode,setSourceMode]=useState<'link'|'upload'>('link');
  const pending=useRef<{id:string;requestId:string}|null>(null),confirmation=useRef<string|null>(null),inFlight=useRef(false);
  const heading=useRef<HTMLHeadingElement>(null);
  const errorId=useId(), titleInput=useRef<HTMLInputElement>(null), sourceInput=useRef<HTMLInputElement>(null), fileInput=useRef<HTMLInputElement>(null);
  const [invalidField,setInvalidField]=useState<'title'|'source'|'file'|null>(null);
  useAdminDraftGuard(dirty || busy || scope!==null);
  function go(next:typeof screen){setScreen(next);requestAnimationFrame(()=>heading.current?.focus());}
  function edit(value:ContentDocument){setDocument(value);setDirty(true);setScope(null);pending.current=null;confirmation.current=null;setError('');setInvalidField(null);setMessage('');}
  function canLeave(){return !inFlight.current&&(!dirty||window.confirm('Discard unsaved content changes?'));}
  function choose(item:ContentItem|null){if(!canLeave())return;setSelected(item);setDocument(item?structuredClone(item.document):empty());setDirty(false);setScope(null);setMessage('');setError('');setInvalidField(null);setConflict(false);setLatest(null);setSourceMode('link');pending.current=null;confirmation.current=null;go('edit');}
  async function run(task:()=>Promise<void>){if(inFlight.current)return;inFlight.current=true;setBusy(true);setMessage('');setError('');setInvalidField(null);try{await task();}catch(e){setError(e instanceof Error?e.message:'The action could not be confirmed.');if(e instanceof RequestError&&e.status===409){setConflict(true);setScope(null);confirmation.current=null;go('edit');}}finally{inFlight.current=false;setBusy(false);}}
  async function upload(file:File){
    const extension=contentAssetExtension(file.name);
    if(!extension||file.size<1||file.size>CONTENT_UPLOAD_LIMIT||(document.kind==='recordings'?extension==='pdf':extension!=='pdf')){setInvalidField('file');setError('A matching MP4/WebM recording or PDF resource up to 50 MiB is required.');fileInput.current?.focus();return;}
    await run(async()=>{const prepared=await operation('upload',{extension,type:CONTENT_MIME[extension],size:file.size});
      const {error}=await createClient().storage.from(CONTENT_BUCKET).uploadToSignedUrl(prepared.path,prepared.token,file,{contentType:CONTENT_MIME[extension],upsert:false});
      if(error)throw new Error('The upload failed. Retry the upload; published content is unchanged.');
      edit({...document,url:prepared.reference});setMessage('Private upload complete. Save the draft, then review publication.');});
  }
  async function save(){if(conflict)return;
    if(!document.title.trim()||document.title!==document.title.trim()||document.title.length>120){setInvalidField('title');setError('The title must contain 1–120 characters without spaces at the beginning or end.');titleInput.current?.focus();return;}
    if(document.kind!=='heading'&&(typeof document.url!=='string'||document.url.length>2048||!isV2ContentUrl(document.url))){setInvalidField(sourceMode==='link'?'source':'file');setError(sourceMode==='link'?'The resource needs a valid web address or protected LMS resource link.':'A completed file upload or valid existing source is required before saving.');(sourceMode==='link'?sourceInput:fileInput).current?.focus();return;}
    if(!validContentDocument(document)){setInvalidField(null);setError('At least one complete resource location is required. Placements before or after a video need a selected recording.');return;}
    await run(async()=>{pending.current??={id:selected?.id??crypto.randomUUID(),requestId:crypto.randomUUID()};const result=await operation('save',{...pending.current,revision:selected?.draft_revision??0,document});
      const current=await operation('workspace',{}) as ContentWorkspace;const saved=current.items.find(i=>i.id===result.id);if(!saved)throw new Error('The saved item could not be reloaded. Retry the same save to recover confirmation.');setWorkspace(current);setSelected(saved);setDocument(saved.document);setDirty(false);pending.current=null;setMessage('Draft saved. The published course has not changed.');});}
  async function review(action:ContentScope['action']){if(!selected||dirty||conflict)return;await run(async()=>{setScope(await operation('scope',{id:selected.id,revision:selected.draft_revision,action}));confirmation.current=crypto.randomUUID();go('review');});}
  async function confirm(){if(!scope||conflict)return;await run(async()=>{await operation('confirm',{...scope,requestId:confirmation.current});const current=await operation('workspace',{}) as ContentWorkspace;setWorkspace(current);const item=current.items.find(i=>i.id===scope.id);setSelected(item&&!item.deleted?item:null);setDocument(item&&!item.deleted?item.document:empty());setScope(null);setDirty(false);setMessage(scope.action==='publish'?'The resource update is published.':scope.action==='unpublish'?'The resource is unpublished.':'The reviewed resource deletion is confirmed.');go('done');});}
  function manageOriginal(batchId:string,sessionKey:string,kind:ContentDocument['kind'],key:string|null,add=false){
    if(!canLeave())return;
    const course=workspace.courses.find(c=>c.batchId===batchId),session=course?.sessions.find(s=>s.key===sessionKey);if(!course||!session)return;
    const item=kind==='heading'||add?null:session.content[kind].find(i=>i.key===key);
    const existing=add?null:workspace.items.find(i=>!i.deleted&&i.document.kind===kind&&i.document.targets.some(t=>t.batchId===batchId&&t.sessionKey===sessionKey&&(kind==='heading'||t.replaceKey===key||i.id===key)));
    setConflict(false);setLatest(null);setSourceMode('link');setError('');setInvalidField(null);setMessage('');setScope(null);pending.current=null;confirmation.current=null;
    if(existing){setDirty(false);setSelected(existing);setDocument(structuredClone(existing.document));go('edit');return;}
    setSelected(null);setDocument({title:add?'':item?.title??session.title,kind,url:kind==='heading'?null:item?.url??'',targets:[{batchId,sessionKey,publicationRevision:course.publicationRevision,placement:'session',anchorKey:null,replaceKey:key,order: add ? Math.min(9999, ((kind==='heading'?0:session.content[kind].length)+1)*100) : kind==='heading'?100:Math.max(1,session.content[kind].findIndex(resource=>resource.key===key)+1)*100}]});setDirty(true);go('edit');
  }
  const readmeResource = document.targets.some(target => courseReadmePosition(target.sessionKey));
  const title=screen==='browse'?'Course content':screen==='review'?'Check the resource update':screen==='done'?'Update confirmed':selected?'Edit resource':'Prepare a resource';
  return <div className={styles.workspace}>
    <header className={styles.heading}><h1 ref={heading} tabIndex={-1}>{title}</h1><p>{screen==='browse'?'Readings, recordings and worksheets, organised by subject.':'Draft changes stay private until publication is confirmed.'}</p></header>
    {error&&<div role="alert" className={styles.error}><h2>{conflict?'A newer version needs review':'The action could not be completed'}</h2><p id={errorId}>{error}</p>{!conflict&&<p>Entered values remain available. The issue above needs attention before retrying.</p>}</div>}
    {message&&<p role="status" className={styles.notice}>{message}</p>}
    {screen==='browse'&&<CourseResourceBrowser workspace={workspace} drafts={drafts} busy={busy} location={location} onLocation={setLocation} onUpdated={setWorkspace} onChoose={choose} onResource={manageOriginal} onAdd={(batch,session,kind)=>manageOriginal(batch,session,kind,null,true)}/>}
    {screen==='edit'&&<><button className={styles.textButton} disabled={busy} onClick={()=>{if(canLeave()){setDirty(false);go('browse');}}}>← Course content</button>
      {conflict&&<section className={styles.card}><h2>Review the latest saved version</h2><p>Another administrator or browser tab changed this resource after it was opened. The entered edits remain below. Loading the latest version prevents one update from overwriting another.</p><button disabled={busy} onClick={()=>void run(async()=>setLatest(await operation('workspace',{}) as ContentWorkspace))}>Load latest version</button>
        {latest&&<><p>Latest saved title: <strong>{latest.items.find(item=>item.id===selected?.id)?.document.title??'New resource'}</strong></p><p>Latest saved source: {latest.items.find(item=>item.id===selected?.id)?.document.url??'No resource source'}</p><p>Continuing keeps the entered edits and updates the comparison version. Saving creates a new draft; publication still requires review.</p><button disabled={busy||!!latest.items.find(item=>item.id===selected?.id)?.deleted} onClick={()=>{const current=latest.items.find(item=>item.id===selected?.id)??null;setWorkspace(latest);setSelected(current);setDocument({...document,targets:document.targets.map(target=>({...target,publicationRevision:latest.courses.find(course=>course.batchId===target.batchId)?.publicationRevision??target.publicationRevision}))});setConflict(false);setLatest(null);setDirty(true);pending.current=null;setError('');setInvalidField(null);}}>Keep edits against this version</button><button disabled={busy} onClick={()=>{const current=latest.items.find(item=>item.id===selected?.id);if(dirty&&!window.confirm('Discard the entered edits and load the saved version?'))return;setWorkspace(latest);setSelected(current&&!current.deleted?current:null);setDocument(current&&!current.deleted?current.document:empty());setConflict(false);setLatest(null);setDirty(false);pending.current=null;setError('');setInvalidField(null);}}>Discard edits and load saved version</button></>}
      </section>}
      <section className={styles.editor} aria-label="Resource editor"><form noValidate onSubmit={e=>{e.preventDefault();void save();}}><fieldset disabled={busy||conflict}><legend>Resource details</legend>
        <label>Resource type<select value={document.kind} disabled={readmeResource||!!selected||document.targets.some(target=>target.replaceKey!==null)} onChange={e=>{const kind=e.target.value as ContentDocument['kind'];edit({...document,kind,url:kind==='heading'?null:document.url??'',targets:document.targets.map(target=>({...target,placement:'session',anchorKey:null,replaceKey:null}))});}}><>{readmeResource ? <option value={document.kind}>Reading material</option> : <><option value="heading">Session heading</option>{Object.entries(V2_SESSION_CONTENT_LABELS).map(([key,label])=><option key={key} value={key}>{label}</option>)}</>}</></select></label>
        <label>Title<input ref={titleInput} aria-invalid={invalidField==='title'||undefined} aria-describedby={invalidField==='title'?errorId:undefined} required maxLength={120} value={document.title} onChange={e=>edit({...document,title:e.target.value})}/></label>
        {document.kind!=='heading'&&<><div className={styles.sourceSwitch} role="group" aria-label="Resource source"><button type="button" aria-pressed={sourceMode==='link'} onClick={()=>{setSourceMode('link');setInvalidField(null);setError('');}}>Use a link</button><button type="button" aria-pressed={sourceMode==='upload'} onClick={()=>{setSourceMode('upload');setInvalidField(null);setError('');}}>Upload a file</button></div>{sourceMode==='link'?<label>Resource URL<input ref={sourceInput} aria-invalid={invalidField==='source'||undefined} aria-describedby={invalidField==='source'?errorId:undefined} required maxLength={2048} value={document.url??''} onChange={e=>edit({...document,url:e.target.value})} placeholder="https://…"/><small>{readmeResource ? 'Notion pages, reading links and protected PDFs are supported.' : 'Existing Notion, recording and protected PDF links remain supported.'}</small></label>:<label>Private file<input ref={fileInput} aria-invalid={invalidField==='file'||undefined} aria-describedby={invalidField==='file'?errorId:undefined} type="file" accept={document.kind==='recordings'?'.mp4,.webm':'.pdf'} onChange={e=>{const file=e.target.files?.[0];if(file)void upload(file);e.target.value='';}}/><small>{document.kind==='recordings'?'MP4 or WebM':'PDF'}, up to 50 MiB. Upload completion does not publish the resource.</small>{document.url&&<small>Current source: {document.url}</small>}</label>}</>}
        {document.kind==='materials'&&!readmeResource&&typeof document.url==='string'&&isV2ContentUrl(document.url)&&v2ReadingPageId(document.url)===null&&<WorksheetQuestionCount url={document.url} title={document.title} disabled={busy||conflict}/>}
        <PlacementEditor itemId={selected?.id} document={document} workspace={workspace} onChange={edit} onRemoveResource={selected&&!dirty&&!conflict?()=>void review('delete'):undefined}/>
        <div className={styles.footer}><span>{dirty?'Unsaved changes':selected?'Saved draft':'New resource'}</span>{(!selected||dirty)&&<button className={styles.primary} type="submit" disabled={busy}>{busy?'Saving…':'Save draft'}</button>}</div>
      </fieldset></form>
      {selected&&!selected.deleted&&!dirty&&!conflict&&<section aria-label="Preview and publish" className={styles.publishTools}>
        <div className={styles.previewLinks}><span>Student preview</span>{Array.from(new Set(document.targets.map(t=>t.batchId))).map(id=><a key={id} aria-label={`Preview as student: ${workspace.courses.find(c=>c.batchId===id)?.title} ↗`} href={`/admin/v2/content/preview/${id}?item=${selected.id}&revision=${selected.draft_revision}`} target="_blank" rel="noreferrer">{workspace.courses.find(c=>c.batchId===id)?.title} ↗</a>)}</div>
        <div className={styles.publishActions}>
          <div className={styles.secondaryResourceActions}><button type="button" className={styles.textButton} disabled={busy} onClick={()=>void review('delete')}>Remove resource</button>
          <MenuTrigger><Button className={styles.textButton} isDisabled={busy}>More actions <span aria-hidden="true">⌄</span></Button><Popover className={styles.resourceMenuPopover} placement="bottom start"><Menu aria-label="Resource actions" className={styles.resourceMenu} onAction={action=>void review(action as 'unpublish'|'delete')} disabledKeys={!selected.visible?['unpublish']:[]}>
            <MenuItem id="unpublish" textValue="Hide from students" className={styles.resourceMenuItem}>Hide from students<small>{selected.visible?'Unpublish, keeping the saved resource.':'Already hidden from students.'}</small></MenuItem>
            <MenuItem id="delete" textValue="Delete resource" className={styles.resourceMenuItem}>Delete resource<small>Review removal from all its locations.</small></MenuItem>
          </Menu></Popover></MenuTrigger></div>
          <button className={styles.primary} disabled={busy} onClick={()=>void review('publish')}>Review changes</button>
        </div><p className={styles.publishHint}>Changes reach students only after review and publication.</p>
      </section>}
    </section></>}
    {screen==='review'&&scope&&<div className={styles.reviewLayout}><section className={styles.card}><h2>What changes</h2><dl className={styles.summary}><dt>Resource</dt><dd>{readmeResource ? 'Reading material' : document.kind==='heading'?'Session heading':V2_SESSION_CONTENT_LABELS[document.kind]}</dd><dt>Title</dt><dd>{document.title}</dd><dt>Action</dt><dd>{scope.action}</dd></dl><h2>Where this appears</h2><p>All current and previous affected placements are listed by the server.</p><ul className={styles.placementList}>{scope.targets.map((target,index)=><li key={index}><strong>{target.courseTitle??'Unavailable course'}</strong><p>{target.sessionTitle??'Unavailable session'} · {CONTENT_PLACEMENTS[target.placement]}</p></li>)}</ul><button disabled={busy} onClick={()=>{setScope(null);go('edit');}}>Back to editing</button></section><aside className={styles.card}><h2>Ready to confirm</h2><p>{scope.action==='publish'?'The reviewed update becomes available to students with the required access.':'Unpublishing or deleting a previously published replacement also hides the replaced original. Deleting a never-published draft leaves the original unchanged.'}</p><p>Existing purchases and access dates remain unchanged. Stored files are not erased by publication changes.</p><button className={styles.primary} disabled={busy} onClick={()=>void confirm()}>{busy?'Confirming…':scope.action==='publish'?'Publish update':`Confirm ${scope.action}`}</button><button className={styles.textButton} disabled={busy} onClick={()=>{setScope(null);go('edit');}}>Cancel review</button></aside></div>}
    {screen==='done'&&<section className={styles.card}><h2>The reviewed action is complete</h2><p>Course access, purchases and the original course records remain preserved.</p><button className={styles.primary} onClick={()=>go('browse')}>Return to course content</button>{selected&&<button onClick={()=>choose(selected)}>View resource</button>}</section>}
  </div>;
}
