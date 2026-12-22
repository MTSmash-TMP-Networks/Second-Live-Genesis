// Three r170's Basis worker creates JS from strings in two Embind factories.
// Use ordinary closures for the browser build. The pinned WASM, KTX2 parser,
// transcoding algorithms and offline model converter stay unchanged.
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const source=process.argv[2]||'node_modules/three/examples/jsm/libs/basis';
const target=process.argv[3]||'browser-basis';
const glue=readFileSync(join(source,'basis_transcoder.js'),'utf8');
const wasm=readFileSync(join(source,'basis_transcoder.wasm'));
assert.equal(createHash('sha256').update(glue).digest('hex'),
 '8478b5b6d6b74e7d3082b89f6417321d8d1dc0307f2b30d4484bb11b441696a1',
 'Basis bindings have changed. Recheck CSP compatibility before updating Three.');

// These two functions are included in the transcoder scope at build time.
// Each call owns its wire arguments, including on reentrant calls.
function craftInvokerFunction(name,types,classType,invoke,target,asyncCall){
 if(asyncCall||types.length<2)throwBindingError('Unsupported Basis signature '+name);
 const method=types[1]!==null&&classType!==null;
 const start=method?1:2,stack=usesDestructorStack(types);
 return createNamedFunction(name,function(...args){
  if(args.length!==types.length-2)throwBindingError('Unexpected argument count for '+name);
  const destructors=stack?[]:null,wire=[];
  for(let i=start;i<types.length;i++){
   wire.push(types[i].toWireType(destructors,i===1?this:args[i-2]));
  }
  const value=invoke(target,...wire);
  if(stack)runDestructors(destructors);
  else for(let i=start;i<types.length;i++){
   const destroy=types[i].destructorFunction;
   if(destroy)destroy(wire[i-start]);
  }
  if(types[0].name!=='void')return types[0].fromWireType(value);
 });
}

function methodCaller(count,ptr,kind){
 const [result,...params]=emval_lookupTypes(count,ptr);
 return emval_addMethodCaller(function(receiver,fn,destructors,address){
  const values=[];
  for(const param of params){
   values.push(param.readValueFromPointer(address));
   address+=param.argPackAdvance;
  }
  const value=kind===1?Reflect.construct(fn,values):Reflect.apply(fn,kind===0?receiver:undefined,values);
  if(!result.isVoid)return emval_returnValue(result,destructors,value);
 });
}

const browser=glue
 .replace(/function newFunc\([\s\S]*?(?=var __embind_register_class_constructor=)/,()=>craftInvokerFunction.toString())
 .replace(/var __emval_get_method_caller=[\s\S]*?(?=var __emval_get_module_property=)/,
  ()=> 'var __emval_get_method_caller='+methodCaller.toString()+';');
assert(!browser.includes('newFunc(')&&browser.includes('function methodCaller('));
// Exercise real WASM registration with the same restriction as the browser.
const context=vm.createContext({console,TextDecoder,TextEncoder,setTimeout,clearTimeout},
 {codeGeneration:{strings:false,wasm:true}});
vm.runInContext(browser,context);
const basis=await context.BASIS({wasmBinary:wasm});
basis.initializeBasis();
assert.equal(typeof basis.KTX2File,'function');
mkdirSync(target,{recursive:true});
writeFileSync(join(target,'basis_transcoder.js'),browser);
writeFileSync(join(target,'basis_transcoder.wasm'),wasm);
console.log('Browser Basis worker initialized with string code generation disabled');
