import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';import {cleanup,render,screen,waitFor} from '@testing-library/react';import userEvent from '@testing-library/user-event';import App from './App';
const preset={id:'preset',ownerId:'',name:'雨夜书店的林晚',description:'在雨夜书店相遇',world:{name:'雨巷小城',description:'海边小城'},scenario:{name:'初遇',summary:'相遇'},persona:{identity:'店员',personality:'温柔',userAddress:'你',sampleLine:'你好'},attributes:[{key:'trust',name:'信任',min:0,max:100,initial:20,visible:true,stages:[{max:100,description:'仍在观察你'}]},{key:'affection',name:'好感',min:0,max:100,initial:20,visible:true,stages:[{max:100,description:'相处自然'}]},{key:'energy',name:'精力',min:0,max:100,initial:70,visible:true,stages:[{max:100,description:'精神不错'}]}],rules:[{id:'a',event:'user_greeted',deltas:{trust:1}},{id:'b',event:'user_helped',deltas:{trust:2}},{id:'c',event:'user_apologized',deltas:{trust:1}}],achievements:[],status:'draft',version:1,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
let items:any[]=[];const json=(data:any,status=200)=>Promise.resolve({ok:status<400,status,json:()=>Promise.resolve(data)} as Response);beforeEach(()=>{localStorage.clear();items=[];vi.stubGlobal('fetch',vi.fn((path:string,opts:any)=>{if(path.includes('/auth/register'))return json({id:'u',email:'a@b.com'});if(path.includes('/auth/login'))return json({token:'session',user:{id:'u',email:'a@b.com'}});if(path.includes('/auth/me'))return json({id:'u',email:'a@b.com'});if(path.includes('/discover/characters'))return json({items:[],nextOffset:null});if(path.includes('/favorites/characters'))return json([]);if(path.endsWith('/characters/preset'))return json(preset);if(path.endsWith('/characters')&&opts?.method==='POST'){const c={...preset,id:'c',ownerId:'u'};items=[c];return json(c)}if(path.endsWith('/characters'))return json(items);if(path.includes('/simulate'))return json({summary:'信任增加',state:{values:{trust:21}},changes:[{key:'trust',before:20,after:21}]});if(path.endsWith('/publish'))return json({...items[0],status:'published'});if(path.includes('/mcp-tokens'))return json([]);if(path.endsWith('/state'))return json({state:{stage:'stranger',values:{trust:20,affection:20,energy:70}},boundaries:[]});if(path.endsWith('/logs')||path.endsWith('/saves'))return json([]);return json({})}))});afterEach(()=>{cleanup();vi.unstubAllGlobals()});
describe('creator flow',()=>{it('registers and shows empty workshop',async()=>{render(<App/>);await userEvent.click(screen.getByRole('button',{name:'登录'}));await userEvent.click(screen.getByRole('button',{name:'还没有账号？注册'}));await userEvent.type(screen.getByLabelText('邮箱'),'a@b.com');await userEvent.type(screen.getByLabelText('密码'),'password123');await userEvent.click(screen.getByRole('button',{name:'注册并登录'}));await userEvent.click(await screen.findByRole('button',{name:'创作者入口'}));expect(await screen.findByText('还没有角色')).toBeTruthy()});it('creates, saves, previews and publishes a draft',async()=>{localStorage.setItem('gw:token','session');render(<App/>);await userEvent.click(await screen.findByRole('button',{name:'创作者入口'}));await userEvent.click(await screen.findByRole('button',{name:'创建角色'}));expect(screen.getByText('步骤 1/6 · 模板/关系氛围')).toBeTruthy();await userEvent.click(screen.getByRole('button',{name:'保存草稿'}));await waitFor(()=>expect(screen.getByText(/已保存/)).toBeTruthy());await userEvent.click(screen.getByRole('button',{name:'步骤 5：预览'}));await userEvent.click(screen.getByRole('button',{name:'试一次互动'}));expect(await screen.findByText(/更信任你了/)).toBeTruthy();await userEvent.click(screen.getByRole('button',{name:'步骤 6：保存/发布'}));await userEvent.click(screen.getByRole('button',{name:'发布角色'}));expect(screen.getByRole('alertdialog')).toBeTruthy();await userEvent.click(screen.getByRole('button',{name:'确认发布'}));expect(await screen.findByText('关系阶段：刚认识')).toBeTruthy()})});
it('shows login error with recovery guidance',async()=>{const original=fetch as any;vi.stubGlobal('fetch',vi.fn((path:string,opts:any)=>path.includes('/auth/login')?json({code:'UNAUTHORIZED',message:'邮箱或密码错误',recoveryHint:'请检查登录信息'},401):original(path,opts)));render(<App/>);await userEvent.click(screen.getByRole('button',{name:'登录'}));await userEvent.type(screen.getByLabelText('邮箱'),'a@b.com');await userEvent.type(screen.getByLabelText('密码'),'password123');await userEvent.click(screen.getByRole('button',{name:'登录'}));expect(await screen.findByText('邮箱或密码错误')).toBeTruthy();expect(screen.getByText('请检查登录信息')).toBeTruthy()});
it('shows character list and preserves wizard edits across steps',async()=>{localStorage.setItem('gw:token','session');items=[{...preset,id:'c',ownerId:'u'}];render(<App/>);await userEvent.click(await screen.findByRole('button',{name:'创作者入口'}));expect(await screen.findByText('雨夜书店的林晚')).toBeTruthy();await userEvent.click(screen.getByRole('button',{name:'继续编辑'}));const name=screen.getByLabelText('角色名称') as HTMLInputElement;await userEvent.clear(name);await userEvent.type(name,'修改后的角色');await userEvent.click(screen.getByRole('button',{name:'下一步'}));await userEvent.click(screen.getByRole('button',{name:'上一步'}));expect((screen.getByLabelText('角色名称') as HTMLInputElement).value).toBe('修改后的角色');expect(screen.getByText(/有新的修改，记得保存/)).toBeTruthy()});


describe('wizard validation and publishing',()=>{
  it('blocks fewer than three event kinds and locates step four',async()=>{
    localStorage.setItem('gw:token','session');items=[{...preset,id:'c',ownerId:'u',rules:preset.rules.map(r=>({...r,event:'user_greeted'}))}];render(<App/>);await userEvent.click(await screen.findByRole('button',{name:'创作者入口'}));
    await userEvent.click(await screen.findByRole('button',{name:'继续编辑'}));
    await userEvent.click(screen.getByRole('button',{name:'步骤 4：互动回应'}));
    expect(screen.getByText(/已覆盖 1 \/ 3～5 种不同互动方式/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button',{name:'下一步'}));
    expect(screen.getByText('步骤 4/6 · 互动回应')).toBeTruthy();
    expect(screen.getAllByText(/3～5 种不同互动方式/).length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole('button',{name:'步骤 6：保存/发布'}));
    await userEvent.click(screen.getByRole('button',{name:'发布角色'}));
    expect(screen.getByText('步骤 4/6 · 互动回应')).toBeTruthy();
  });
  it('locates a structured server error inside an advanced section',async()=>{
    localStorage.setItem('gw:token','session');items=[{...preset,id:'c',ownerId:'u'}];
    const original=fetch as any;
    vi.stubGlobal('fetch',vi.fn((path:string,opts:any)=>path.endsWith('/characters/c')&&opts?.method==='PATCH'?json({code:'VALIDATION',message:'关系状态阶段必须覆盖最大值',recoveryHint:'请修改阶段',details:{step:4,field:'attributes.stages',index:0}},400):original(path,opts)));
    render(<App/>);await userEvent.click(await screen.findByRole('button',{name:'创作者入口'}));await userEvent.click(await screen.findByRole('button',{name:'继续编辑'}));
    await userEvent.click(screen.getByRole('button',{name:'保存草稿'}));
    expect(await screen.findByText('关系状态阶段必须覆盖最大值')).toBeTruthy();
    await userEvent.click(screen.getByRole('button',{name:'定位并修改'}));
    await waitFor(()=>expect(screen.getByText('步骤 4/6 · 互动回应')).toBeTruthy());
    const target=document.getElementById('attribute-0-stage-0-max') as HTMLInputElement;
    expect(target.closest('details')?.open).toBe(true);
    expect(document.activeElement).toBe(target);
  });
  it('cancels publishing and publishes only after confirmation',async()=>{
    localStorage.setItem('gw:token','session');items=[{...preset,id:'c',ownerId:'u'}];render(<App/>);await userEvent.click(await screen.findByRole('button',{name:'创作者入口'}));
    await userEvent.click(await screen.findByRole('button',{name:'继续编辑'}));
    await userEvent.click(screen.getByRole('button',{name:'步骤 6：保存/发布'}));
    await userEvent.click(screen.getByRole('button',{name:'发布角色'}));
    expect(screen.getByRole('alertdialog').textContent).toContain('已发布版本不可直接编辑');
    await userEvent.click(screen.getByRole('button',{name:'取消'}));
    expect((fetch as any).mock.calls.some(([path]:[string])=>path.endsWith('/publish'))).toBe(false);
    await userEvent.click(screen.getByRole('button',{name:'发布角色'}));
    await userEvent.click(screen.getByRole('button',{name:'确认发布'}));
    await waitFor(()=>expect((fetch as any).mock.calls.some(([path]:[string])=>path.endsWith('/publish'))).toBe(true));
  });
});
it('restores a direct relationship route without pushing a duplicate history entry',async()=>{localStorage.setItem('gw:token','session');history.replaceState(null,'','/relationships/c');const original=fetch as any;vi.stubGlobal('fetch',vi.fn((path:string,opts:any)=>path.endsWith('/characters/c')?json({...preset,id:'c'}):path.includes('/me/relationships')?json({items:[],nextOffset:null,unavailableCount:0}):original(path,opts)));const push=vi.spyOn(history,'pushState');render(<App/>);expect(await screen.findByText('当前已保存状态')).toBeTruthy();expect(push).not.toHaveBeenCalled();history.replaceState(null,'','/relationships');window.dispatchEvent(new PopStateEvent('popstate'));await screen.findByRole('heading',{name:'我的关系'});history.replaceState(null,'','/relationships/c');window.dispatchEvent(new PopStateEvent('popstate'));expect(await screen.findByText('当前已保存状态')).toBeTruthy();expect(push).not.toHaveBeenCalled();push.mockRestore();history.replaceState(null,'','/')});
