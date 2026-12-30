// The programs of the light map. One plane, seen by one camera: `cam` is the place, its scale and its
// height in the window, `per` the tilt, the eye's distance, the place's side and the turn.

const CAMERA = `
uniform vec4 cam;uniform vec4 per;uniform vec2 res;
vec3 place(vec2 p,float h){
  vec2 q=(p-cam.xy)*cam.z;float c=cos(per.x),s=sin(per.x);
  q=vec2(q.x*cos(per.w)-q.y*sin(per.w),q.x*sin(per.w)+q.y*cos(per.w));
  float w=per.y/max(per.y+q.y*s-h*c,1.);
  return vec3(per.z+q.x*w,cam.w-(q.y*c+h*s)*w,w);
}
vec4 clip(vec3 v){return vec4(v.x/res.x*2.-1.,1.-v.y/res.y*2.,0.,1.);}`;

/** The ground under the words stays quiet. */
const VEIL = `
uniform vec2 veil;uniform vec2 fog;
float veiled(vec3 q){
  float at=veil.x<0.?res.x-q.x:q.x;
  float n=smoothstep(abs(veil.x)-mix(.07,.14,fog.x)*res.x,abs(veil.x)+mix(.12,.21,fog.x)*res.x,at);
  return mix(1.,n,veil.y)*mix(1.,smoothstep(.4*res.y,.55*res.y,q.y),fog.y);
}`;

/** Behind the hero's small line there is nothing; `scene/quiet.ts` has the same sum. */
const QUIET = `
uniform vec4 quiet;uniform vec3 hush;
float seen(vec2 p){
  return 1.-hush.z*(1.-smoothstep(0.,1.,length(max(abs(p-quiet.xy)-quiet.zw,0.)/hush.xy)));
}`;

/** Over the hero's ground and the last one the map is white; its corners are theirs. */
const SKY = `
precision highp float;
uniform vec4 sky;uniform vec2 size;uniform float dpr;uniform vec3 onSky;uniform vec3 onPage;
float inSky(){
  vec2 p=vec2(gl_FragCoord.x,size.y*dpr-gl_FragCoord.y)/dpr;float side=min(p.x,size.x-p.x);
  float cut=side<sky.z?sky.z-sqrt(max(0.,sky.z*sky.z-(sky.z-side)*(sky.z-side))):0.;
  return max(step(p.y,sky.x-cut),step(sky.y+cut,p.y));
}`;

const LINE_INK = `
uniform float alpha;varying float v;
void main(){float a=alpha*v;gl_FragColor=vec4(mix(onPage,onSky,inSky())*a,a);}`;

export const point = {
  vertex: `attribute vec4 a;${CAMERA}${VEIL}${QUIET}
uniform vec4 wave;uniform vec4 look;uniform float dpr;uniform float unit;uniform vec2 home;
varying float v;varying float g;varying float office;
void main(){
  float h=a.w>0.?look.x*a.w*look.w:0.;vec3 q=place(a.xy,h);gl_Position=clip(q);
  float d=distance(a.xy,home);float near=smoothstep(.6,4.,cam.z/unit);float seed=fract(a.z);
  float extra=step(1.5,a.z);
  float woke=smoothstep(0.,90.,wave.x-d+60.*seed)*mix(1.,smoothstep(1.2,3.,cam.z/unit),extra);
  float lit=0.;
  for(int i=0;i<3;i++){
    float r=wave.x-float(i)*430.;float e=(d-r)/95.;lit+=exp(-e*e)*step(0.,r)*(1.-.25*float(i));
  }
  float p=(d-wave.z)/(.09*wave.z+4.);lit+=wave.w*exp(-p*p);
  office=a.w>0.?look.x:0.;
  float rest=mix(mix(.62+.38*seed,.42+.5*seed,near),1.,office);
  rest*=mix(1.,look.y,1.-step(.001,a.w));
  float hide=veiled(q);
  v=woke*rest*look.z*mix(.42*fog.x,1.,hide)+lit*look.z*1.15*mix(.55*fog.x,1.,hide);v*=seen(q.xy);
  g=clamp(lit,0.,1.);
  float s=mix(2.35+3.*pow(seed,7.),1.9+1.1*seed,near)*(1.+.9*lit)*(1.+near*.5)+office*(2.2+3.2*near);
  gl_PointSize=clamp(s*mix(1.,q.z,.7),1.2,16.)*3.*dpr*(q.z>4.?0.:1.);
}`,
  fragment: `${SKY}
uniform float add;varying float v;varying float g;varying float office;
void main(){
  float r=length(gl_PointCoord*2.-1.);float core=smoothstep(.36,.27,r);
  float halo=pow(max(0.,1.-r),2.2)*(.3+.75*g);float s=inSky();float glow=max(s,add);
  float a=min((core+halo*glow)*v,1.);if(a<.004)discard;
  vec3 ink=mix(mix(onPage,onSky,s),vec3(1.),g*glow*.6);
  gl_FragColor=vec4(ink*a,a*mix(1.,.55,glow));
}`,
};

export const line = {
  vertex: `attribute vec2 a;${CAMERA}${VEIL}
uniform vec4 wave;uniform vec2 home;varying float v;
void main(){
  vec3 q=place(a,0.);gl_Position=clip(q);float r=wave.x-distance(a,home);float e=r/170.;
  v=smoothstep(-60.,260.,r)*(1.+1.6*exp(-e*e))*mix(.08*fog.x,1.,veiled(q));if(q.z>3.5)v=0.;
}`,
  fragment: `${SKY}${QUIET}
uniform float alpha;varying float v;
void main(){
  vec2 p=vec2(gl_FragCoord.x,size.y*dpr-gl_FragCoord.y)/dpr;
  float a=alpha*v*seen(p);gl_FragColor=vec4(mix(onPage,onSky,inSky())*a,a);
}`,
};

export const stem = {
  vertex: `attribute vec4 a;${CAMERA}${VEIL}
uniform vec4 look;varying float v;
void main(){vec3 q=place(a.xy,look.x*a.w*look.w*a.z);v=a.z*veiled(q);gl_Position=clip(q);}`,
  fragment: `${SKY}${LINE_INK}`,
};

export const ring = {
  vertex: `attribute vec3 a;${CAMERA}
uniform vec2 rad;uniform vec2 home;varying float v;
void main(){v=sin(a.z*3.14159);gl_Position=clip(place(home+a.xy*(rad.x+a.z*rad.y),0.));}`,
  fragment: `${SKY}
uniform float alpha;varying float v;
void main(){float a=alpha*max(v,0.);gl_FragColor=vec4(mix(onPage,onSky,inSky())*a,a);}`,
};

export const area = {
  vertex: `attribute vec2 a;${CAMERA}
varying float v;void main(){v=1.;gl_Position=clip(place(a,0.));}`,
  fragment: `${SKY}${LINE_INK}`,
};
