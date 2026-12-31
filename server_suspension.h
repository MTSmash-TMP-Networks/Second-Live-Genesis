/* Four-wheel suspension for the interpolated terrain branch in
 * vehicle_dynamics.suspension_step. All inputs are current-step values.
 * A steep pose or crater-dependent bump stop returns None, so the caller
 * replays the original Python solver from the unmodified initial pose.
 * Keep arithmetic in the exact Python order, including all substeps. */
static double spring_clamp(double x,double lo,double hi) {
    return lo<x && x<hi ? x : x<=lo ? lo : hi;
}

static PyObject *spring_step(PyObject *self,PyObject *args) {
    PyObject *springs,*old_ground,*ground;
    double old_center,center,step,y,pitch,roll,vy,pr,rr;
    double mass,compression,droop,ix,iz,long_torque,lat_torque,g,ride,limit;
    int count,has_craters;
    if(!PyArg_ParseTuple(args,"OOO(dd)id(dddddd)(ddddddd)(ddd)p",
                        &springs,&old_ground,&ground,&old_center,&center,&count,&step,
                        &y,&pitch,&roll,&vy,&pr,&rr,&mass,&compression,&droop,
                        &ix,&iz,&long_torque,&lat_torque,&g,&ride,&limit,&has_craters))
        return NULL;
    if(count<=0 || count>128 || mass<=0. || g<=0. || ix<=0. || iz<=0. ||
       fabs(pitch)+fabs(roll)>.12) Py_RETURN_NONE;
    struct Spring {
        double wx,wz,dx,dz,rest,k,damper,before,after,height;
        int contact;
    } wheels[4];
    for(int j=0;j<4;j++) {
        PyObject *s=item(springs,j);
        if(!s)return NULL;
        wheels[j]=(struct Spring){
            component(s,0),component(s,1),component(s,2),component(s,3),
            component(s,4),component(s,5),component(s,6),
            component(old_ground,j),component(ground,j),0.,0};
        if(PyErr_Occurred())return NULL;
    }
    double sp=sin(pitch),cp=cos(pitch),side=cp*sin(roll),up=cp*cos(roll),land=0.;
    if(up<.35)up=.35;
    for(int i=0;i<count;i++) {
        double t=(double)(i+1)/count;
        double fy=-mass*g,tx=0.,tz=0.,support=0.;
        for(int j=0;j<4;j++) {
            struct Spring *w=&wheels[j];
            w->height=w->before+(w->after-w->before)*t;
            double ry=side*w->wx-sp*w->wz;
            double delta=ride+(w->height-y-ry)/up;
            w->contact=0;
            if(delta>=-droop) {
                double speed=vy-pr*w->dz+rr*w->dx;
                double force=spring_clamp(w->rest+w->k*delta-w->damper*speed,0.,w->rest*5.);
                if(force>1e-5) {
                    w->contact=1;
                    support+=force;fy+=force;tx-=force*w->dz;tz+=force*w->dx;
                }
            }
        }
        double load=spring_clamp(support/(mass*g),0.,1.);
        tx+=long_torque*load;tz+=lat_torque*load;
        pr=spring_clamp((pr+tx/ix*step)*exp(-step*(load>.01?.55:.18)),-2.4,2.4);
        rr=spring_clamp((rr+tz/iz*step)*exp(-step*(load>.01?.65:.18)),-2.4,2.4);
        vy=spring_clamp(vy+fy/mass*step,-22.,12.);
        double previous_y=y;
        y+=vy*step;
        pitch=spring_clamp(pitch+pr*step,-limit,limit);
        roll=spring_clamp(roll+rr*step,-limit,limit);
        if(fabs(pitch)>=limit && pitch*pr>0.)pr=0.;
        if(fabs(roll)>=limit && roll*rr>0.)rr=0.;
        /* A steep result requires fresh projected wheel samples at this
         * exact substep, even if the remaining angle would later decrease. */
        if(fabs(pitch)+fabs(roll)>.12)Py_RETURN_NONE;
        cp=cos(pitch);sp=sin(pitch);side=cp*sin(roll);up=cp*cos(roll);
        if(up<.35)up=.35;
        double floor_y=-INFINITY;
        for(int j=0;j<4;j++) {
            struct Spring *w=&wheels[j];
            double bound=w->height+(ride-compression)*up-(side*w->wx-sp*w->wz)-.035;
            if(bound>floor_y)floor_y=bound;
        }
        double center_now=old_center*(1.-t)+center*t;
        double center_floor=center_now+ride-.12;
        if(center_floor>floor_y)floor_y=center_floor;
        if(y<floor_y) {
            if(has_craters)Py_RETURN_NONE;
            if(-vy>land)land=-vy;
            y=floor_y;
            double bounce=spring_clamp((floor_y-previous_y)/(step>1e-6?step:1e-6),0.,5.5);
            if(vy<=0.)vy=0.;
            if(bounce>vy)vy=bounce;
        }
    }
    return Py_BuildValue("(dddddddddd[OOOO])",y,pitch,roll,vy,pr,rr,land,side,sp,up,
                         wheels[0].contact?Py_True:Py_False,wheels[1].contact?Py_True:Py_False,
                         wheels[2].contact?Py_True:Py_False,wheels[3].contact?Py_True:Py_False);
}
