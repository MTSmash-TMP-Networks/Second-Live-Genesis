/* Exact numeric kernels for Second Live's authoritative Python simulation.
 * This module keeps no vehicle/world state and owns no cache. All geometry,
 * dimensions and poses are read from the live rows on every call.
 * The Python solver still validates every candidate with the same SAT.
 */
#define PY_SSIZE_T_CLEAN
#include <Python.h>
#include <math.h>

static PyObject *k_position, *k_towed, *k_shape, *k_size, *k_machine, *k_service,
                *k_width, *k_height, *k_length;

static PyObject *item(PyObject *seq, Py_ssize_t i) {
    if (!seq) return NULL;
    if (PyList_CheckExact(seq) && i < PyList_GET_SIZE(seq)) return PyList_GET_ITEM(seq,i);
    if (PyTuple_CheckExact(seq) && i < PyTuple_GET_SIZE(seq)) return PyTuple_GET_ITEM(seq,i);
    PyErr_SetString(PyExc_TypeError,"Expected a metric list/tuple");
    return NULL;
}
static double number(PyObject *o) {
    if (!o) return -1.0; /* caller checks the pending exception */
    return PyFloat_CheckExact(o) ? PyFloat_AS_DOUBLE(o) : PyFloat_AsDouble(o);
}
static double component(PyObject *seq, Py_ssize_t i) {
    return number(item(seq,i));
}
static PyObject *field(PyObject *row, PyObject *key) {
    /* Actual car rows and collision profiles are dictionaries (or dict
     * subclasses with ordinary storage). Unexpected types use Python. */
    if (!PyDict_CheckExact(row)) {
        PyErr_SetString(PyExc_TypeError,"Expected a live vehicle dictionary");
        return NULL;
    }
    return PyDict_GetItemWithError(row,key);
}
static double required(PyObject *row, PyObject *key) {
    PyObject *o=field(row,key);
    if(!o && !PyErr_Occurred()) PyErr_SetObject(PyExc_KeyError,key);
    return number(o);
}
static int truth(PyObject *o) {
    return o ? PyObject_IsTrue(o) : (PyErr_Occurred() ? -1 : 0);
}

/* Conservative full-chassis candidate list, in authoritative insertion
 * order. Never store a row, position or shape between calls. */
static PyObject *coarse_cars(PyObject *self, PyObject *args) {
    PyObject *cars,*p,*exclude;
    double pad,default_radius;
    if(!PyArg_ParseTuple(args,"OOdOd",&cars,&p,&pad,&exclude,&default_radius)) return NULL;
    if(!PyDict_CheckExact(cars)) {
        PyErr_SetString(PyExc_TypeError,"Expected vehicle registry dictionary");
        return NULL;
    }
    double x=component(p,0),z=component(p,2);
    if(PyErr_Occurred()) return NULL;
    double default_reach=pad+default_radius;
    PyObject *out=PyList_New(0);
    if(!out) return NULL;
    Py_ssize_t pos=0;
    PyObject *key,*row;
    while(PyDict_Next(cars,&pos,&key,&row)) {
        if(row==exclude) continue;
        int towed=truth(field(row,k_towed));
        if(towed<0) goto fail;
        if(towed) continue;
        PyObject *location=field(row,k_position);
        if(!location) { if(!PyErr_Occurred()) PyErr_SetObject(PyExc_KeyError,k_position); goto fail; }
        double dx=fabs(component(location,0)-x),dz=fabs(component(location,2)-z);
        if(PyErr_Occurred()) goto fail;
        PyObject *shape=field(row,k_shape);
        int has_shape=truth(shape);
        if(has_shape<0) goto fail;
        double reach=default_reach;
        if(has_shape) {
            PyObject *size=field(shape,k_size);
            if(!size) { if(!PyErr_Occurred()) PyErr_SetObject(PyExc_KeyError,k_size); goto fail; }
            double w=component(size,0),h=component(size,1),l=component(size,2);
            if(PyErr_Occurred()) goto fail;
            reach=pad+sqrt(w*w+h*h+l*l);
        } else {
            int machine=truth(field(row,k_machine));
            if(machine<0)goto fail;
            if(!machine) {
                machine=truth(field(row,k_service));
                if(machine<0)goto fail;
            }
            if(machine) {
                double w=required(row,k_width),h=required(row,k_height),l=required(row,k_length);
                if(PyErr_Occurred())goto fail;
                reach=pad+sqrt(w*w+h*h+l*l);
            }
        }
        if(dx<=reach && dz<=reach && PyList_Append(out,row)<0)goto fail;
    }
    return out;
fail:
    Py_DECREF(out);
    return NULL;
}

/* Already immutable model outlines are used as cache keys. Mutable point
 * lists get snapshotted as before so edits cannot return an old result. */
static PyObject *hull_key(PyObject *self,PyObject *hull){
    if(PyTuple_CheckExact(hull)){
        Py_ssize_t n=PyTuple_GET_SIZE(hull);
        Py_ssize_t i=0;
        for(;i<n;i++)if(!PyTuple_CheckExact(PyTuple_GET_ITEM(hull,i)))break;
        if(i==n)return Py_NewRef(hull);
    }
    PyObject *seq=PySequence_Fast(hull,"Expected outline sequence");
    if(!seq)return NULL;
    Py_ssize_t n=PySequence_Fast_GET_SIZE(seq);
    PyObject *out=PyTuple_New(n);
    if(!out){Py_DECREF(seq);return NULL;}
    for(Py_ssize_t i=0;i<n;i++){
        PyObject *p=PySequence_Tuple(PySequence_Fast_GET_ITEM(seq,i));
        if(!p){Py_DECREF(seq);Py_DECREF(out);return NULL;}
        PyTuple_SET_ITEM(out,i,p);
    }
    Py_DECREF(seq);return out;
}

static PyObject *hull_span(PyObject *self, PyObject *args) {
    PyObject *hull;
    double nx,nz;
    if(!PyArg_ParseTuple(args,"Odd",&hull,&nx,&nz))return NULL;
    Py_ssize_t n=PyTuple_CheckExact(hull)?PyTuple_GET_SIZE(hull):PyList_CheckExact(hull)?PyList_GET_SIZE(hull):-1;
    if(n<0){PyErr_SetString(PyExc_TypeError,"Expected convex outline");return NULL;}
    double lo=INFINITY,hi=-INFINITY;
    for(Py_ssize_t i=0;i<n;++i){
        PyObject *point=item(hull,i);
        double x=component(point,0),z=component(point,1);
        if(PyErr_Occurred())return NULL;
        double v=nx*x+nz*z;
        if(v<lo)lo=v;
        if(v>hi)hi=v;
    }
    return Py_BuildValue("(dd)",lo,hi);
}

static PyObject *outline_bounds(PyObject *self, PyObject *args) {
    PyObject *hull;
    double px,pz,c,s;
    if(!PyArg_ParseTuple(args,"ddddO",&px,&pz,&c,&s,&hull))return NULL;
    Py_ssize_t n=PyTuple_CheckExact(hull)?PyTuple_GET_SIZE(hull):PyList_CheckExact(hull)?PyList_GET_SIZE(hull):-1;
    if(n<0){PyErr_SetString(PyExc_TypeError,"Expected convex outline");return NULL;}
    double x0=INFINITY,x1=-INFINITY,z0=INFINITY,z1=-INFINITY;
    for(Py_ssize_t i=0;i<n;++i){
        PyObject *point=item(hull,i);
        double x=component(point,0),z=component(point,1);
        if(PyErr_Occurred())return NULL;
        double u=px+x*c+z*s,v=pz-x*s+z*c;
        if(u<x0)x0=u;
        if(u>x1)x1=u;
        if(v<z0)z0=v;
        if(v>z1)z1=v;
    }
    return Py_BuildValue("(dddd)",x0,z0,x1-x0,z1-z0);
}

static double height_vertex(PyObject *heights, Py_ssize_t i) {
    if(PyByteArray_CheckExact(heights))return (unsigned char)PyByteArray_AS_STRING(heights)[i];
    return number(PyList_GET_ITEM(heights,i));
}
static PyObject *height_sample(PyObject *self, PyObject *args) {
    PyObject *heights;
    int rows,width,frontier;
    double x,z,half,step;
    if(!PyArg_ParseTuple(args,"Oiiddidd",&heights,&rows,&width,&x,&z,&frontier,&half,&step))return NULL;
    if(x>half && frontier)return PyFloat_FromDouble(-5.);
    if(rows<2 || width<2 || step<=0. || !isfinite(x) || !isfinite(z)) {
        PyErr_SetString(PyExc_ValueError,"Invalid terrain sample");
        return NULL;
    }
    Py_ssize_t n=PyList_CheckExact(heights)?PyList_GET_SIZE(heights):PyByteArray_CheckExact(heights)?PyByteArray_GET_SIZE(heights):-1;
    if(n<(Py_ssize_t)rows*width){PyErr_SetString(PyExc_ValueError,"Invalid heightfield");return NULL;}
    double u=(x+half)/step,v=(z+half)/step;
    if(u<0.)u=0.;else if(u>width-1.)u=width-1.;
    if(v<0.)v=0.;else if(v>rows-1.)v=rows-1.;
    int i=u<width-1?(int)u:width-2,j=v<rows-1?(int)v:rows-2;
    double a=u-i,b=v-j;
    Py_ssize_t k=(Py_ssize_t)j*width+i;
    double h00=height_vertex(heights,k),h10=height_vertex(heights,k+1),
           h01=height_vertex(heights,k+width),h11=height_vertex(heights,k+width+1);
    if(PyErr_Occurred())return NULL;
    double result=a+b<=1.?h00+(h10-h00)*a+(h01-h00)*b:h11+(h01-h11)*(1.-a)+(h10-h11)*(1.-b);
    return PyFloat_FromDouble(result/100.);
}

/* Keep the exact existing separating axes, including every cross product.
 * No normal rounding or hull simplification. Convert hull points once for
 * the complete SAT query instead of rebuilding Python vectors per axis. */
typedef struct { double x,y,z; } Vec;
typedef struct { double x,z; } Point;
typedef struct {
    Vec position,axis[3]; Point *hull; Py_ssize_t n;
    double base,h;
} Frame;
static Vec read_vec(PyObject *o) {
    Vec p={component(o,0),component(o,1),component(o,2)};return p;
}
static double dot(Vec a, Vec b){return a.x*b.x+a.y*b.y+a.z*b.z;}
static Vec cross(Vec a, Vec b){
    Vec c={a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x};return c;
}
static int read_frame(PyObject *o,Frame *f){
    f->position=read_vec(item(o,0));PyObject *axes=item(o,1),*hull=item(o,2);
    for(int i=0;i<3;i++)f->axis[i]=read_vec(item(axes,i));
    f->base=component(o,3);f->h=component(o,4);
    if(PyErr_Occurred())return 0;
    f->n=PyTuple_CheckExact(hull)?PyTuple_GET_SIZE(hull):PyList_CheckExact(hull)?PyList_GET_SIZE(hull):-1;
    if(f->n<=0){PyErr_SetString(PyExc_ValueError,"Invalid chassis outline");return 0;}
    f->hull=PyMem_New(Point,f->n);
    if(!f->hull){PyErr_NoMemory();return 0;}
    for(Py_ssize_t i=0;i<f->n;i++){
        PyObject *p=item(hull,i);
        f->hull[i]=(Point){component(p,0),component(p,1)};
        if(PyErr_Occurred())return 0;
    }
    return 1;
}
static Vec *read_edges(PyObject *o,Py_ssize_t *n){
    *n=PyTuple_CheckExact(o)?PyTuple_GET_SIZE(o):PyList_CheckExact(o)?PyList_GET_SIZE(o):-1;
    if(*n<=0){PyErr_SetString(PyExc_ValueError,"Invalid separating axes");return NULL;}
    Vec *out=PyMem_New(Vec,*n);
    if(!out){PyErr_NoMemory();return NULL;}
    for(Py_ssize_t i=0;i<*n;i++){
        out[i]=read_vec(item(o,i));
        if(PyErr_Occurred()){PyMem_Free(out);return NULL;}
    }
    return out;
}
static void span(Frame *f,Vec n,double *lo,double *hi){
    double nx=dot(n,f->axis[0]),ny=dot(n,f->axis[1]),nz=dot(n,f->axis[2]);
    double offset=dot(f->position,n);
    double l=INFINITY,h=-INFINITY;
    for(Py_ssize_t i=0;i<f->n;i++){
        double v=nx*f->hull[i].x+nz*f->hull[i].z;
        if(v<l)l=v;
        if(v>h)h=v;
    }
    double u=ny*f->base,v=ny*(f->base+f->h);
    *lo=offset+l+(v<u?v:u);*hi=offset+h+(v>u?v:u);
}
static int separated(Frame *a,Frame *b,Vec n){
    double len=sqrt(dot(n,n));
    if(len<1e-8)return 0;
    double al,ah,bl,bh;
    span(a,n,&al,&ah);span(b,n,&bl,&bh);
    double left=ah-bl,right=bh-al;
    return (right<left?right:left)<=1e-8*len;
}
static PyObject *separated_axes(PyObject *self,PyObject *args){
    PyObject *a,*b,*ae,*be;int remaining;
    if(!PyArg_ParseTuple(args,"OOOOi",&a,&b,&ae,&be,&remaining))return NULL;
    Frame fa={0},fb={0};Vec *av=NULL,*bv=NULL;Py_ssize_t na,nb;
    int result=0;
    if(!read_frame(a,&fa)||!read_frame(b,&fb))goto fail;
    av=read_edges(ae,&na);bv=read_edges(be,&nb);
    if(!av||!bv)goto fail;
    if(!remaining){
        if(separated(&fa,&fb,av[0])){result=1;goto done;}
        for(Py_ssize_t i=1;i<na;i++)if(separated(&fa,&fb,cross(av[0],av[i]))){result=1;goto done;}
        if(separated(&fa,&fb,bv[0])){result=1;goto done;}
        for(Py_ssize_t i=1;i<nb;i++)if(separated(&fa,&fb,cross(bv[0],bv[i]))){result=1;goto done;}
        for(Py_ssize_t i=0;i<nb;i++)if(separated(&fa,&fb,cross(av[0],bv[i]))){result=1;goto done;}
        for(Py_ssize_t i=1;i<na;i++)if(separated(&fa,&fb,cross(av[i],bv[0]))){result=1;goto done;}
    }else{
        for(Py_ssize_t i=1;i<na;i++)for(Py_ssize_t j=1;j<nb;j++)
            if(separated(&fa,&fb,cross(av[i],bv[j]))){result=1;goto done;}
    }
done:
    PyMem_Free(fa.hull);PyMem_Free(fb.hull);PyMem_Free(av);PyMem_Free(bv);
    return PyBool_FromLong(result);
fail:
    PyMem_Free(fa.hull);PyMem_Free(fb.hull);PyMem_Free(av);PyMem_Free(bv);
    return NULL;
}

static PyMethodDef methods[]={
    {"coarse_cars",coarse_cars,METH_VARARGS,"Live conservative vehicle pair candidates."},
    {"hull_key",hull_key,METH_O,"Immutable exact hull snapshot."},
    {"hull_span",hull_span,METH_VARARGS,"Exact unrounded convex support interval."},
    {"outline_bounds",outline_bounds,METH_VARARGS,"Exact transformed XZ footprint bounds."},
    {"height_sample",height_sample,METH_VARARGS,"Exact triangle heightfield sample."},
    {"separated_axes",separated_axes,METH_VARARGS,"Exact chassis separating axis projection."},
    {NULL,NULL,0,NULL}
};
static struct PyModuleDef module={PyModuleDef_HEAD_INIT,"_server_geometry",NULL,-1,methods};
PyMODINIT_FUNC PyInit__server_geometry(void) {
#define KEY(var,name) do { var=PyUnicode_InternFromString(name);if(!var)return NULL; } while(0)
    KEY(k_position,"position");KEY(k_towed,"towed");KEY(k_shape,"collisionShape");KEY(k_size,"size");
    KEY(k_machine,"constructionMachine");KEY(k_service,"serviceMachine");
    KEY(k_width,"width");KEY(k_height,"height");KEY(k_length,"length");
#undef KEY
    return PyModule_Create(&module);
}
