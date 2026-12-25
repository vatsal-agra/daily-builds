// Real formulas, used by the CLI gallery, the studio and the tests.
export const GALLERY = {
  lens: `title: Thin lens
1/f = 1/u + 1/v
u: 10..100 cm "Object distance"
v: 10..100 cm "Image distance"
f: 5..50 cm "Focal length"
example: u=30, v=60`,
  quadratic: `title: Positive root of a quadratic
x^2 + p*x + q = 0
p: -10..10 "Coefficient of x"
q: -10..10 "Constant term"
x: 0.1..10 "Root"
example: p=1, q=-6`,
  windchill: `title: Wind chill
W = 13.12 + 0.6215*T - 11.37*v^0.16 + 0.3965*T*v^0.16
T: -40..10 °C "Air temperature"
v: 5..100 km/h "Wind speed at 10 m"
W: auto °C "Feels like"
example: T=-10, v=30`,
  dewpoint: `title: Dew point
D = 243.04*(ln(R/100) + 17.625*T/(243.04+T))/(17.625 - ln(R/100) - 17.625*T/(243.04+T))
T: 0..40 °C "Air temperature"
R: 20..100 % "Relative humidity"
D: -25..40 °C "Dew point"
example: T=25, R=60`,
  sunset: `title: Half the length of the day
H = acosd(-tand(L)*tand(d))/15
L: 0..60 ° "Latitude"
d: -23.4..23.4 ° "Declination of the sun"
H: 3..9 h "Noon to sunset"
example: L=52, d=15`,
  bmi: `title: Body mass index
B = m/h^2
m: 40..150 kg "Mass"
h: 1.4..2.1 m "Height"
B: 12..60 kg/m² "Body mass index"
example: m=70, h=1.75`,
  manning: `title: Flow in an open channel (Manning)
V = R^(2/3)*sqrt(S)/n
R: 0.05..5 m "Hydraulic radius"
S: 0.0001..0.05 "Slope"
n: 0.01..0.1 "Roughness"
V: 0.1..20 m/s "Mean velocity"
example: R=1, S=0.001, n=0.03`,
  pipe: `title: Head loss in a pipe (Darcy-Weisbach)
let g = 9.81
h = 8*f*L*Q^2/(pi^2*g*D^5)
f: 0.01..0.05 "Friction factor"
L: 10..1000 m "Length"
Q: 0.01..1 m³/s "Flow"
D: 0.1..1 m "Diameter"
h: 0.01..100 m "Head loss"
example: f=0.02, L=100, Q=0.1, D=0.3`,
  heatindex: `title: Heat index
H = -42.379 + 2.04901523*T + 10.14333127*R - 0.22475541*T*R - 0.00683783*T^2 - 0.05481717*R^2 + 0.00122874*T^2*R + 0.00085282*T*R^2 - 0.00000199*T^2*R^2
T: 80..110 °F "Air temperature"
R: 40..80 % "Relative humidity"
H: 80..160 °F "Feels like"
example: T=90, R=60`,
  projectile: `title: Height of a thrown ball
let g = 9.81
h = v*t - g*t^2/2
v: 5..30 m/s "Launch speed, straight up"
t: 0.1..5 s "Time"
h: 0..45 m "Height"
example: v=20, t=1.5`,
};
