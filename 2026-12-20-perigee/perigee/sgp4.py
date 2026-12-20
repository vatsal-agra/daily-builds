"""SGP4 / SDP4 orbit propagation.

This implements the analytical propagator that NORAD two-line element sets
are fitted against, following the reference formulation in

    D. A. Vallado, P. Crawford, R. Hujsak, T. S. Kelso,
    "Revisiting Spacetrack Report #3", AIAA 2006-6753.

Near-earth orbits (period < 225 min) use SGP4: secular effects of the J2, J3,
J4 zonal harmonics and atmospheric drag (power-density model, with the
simplified form for perigee < 220 km), then long- and short-period
periodics. Deep-space orbits use SDP4, which adds lunar and solar secular and
periodic perturbations (`_dscom`, `_dpper`, `_dsinit`) and, for 12-hour and
24-hour resonant orbits (GPS/Molniya, geosynchronous), a numerical
integration of the resonance terms (`_dspace`).

Constants are WGS-72, as required by the element sets. Operation mode is
Vallado's "improved" mode. Output is position [km] and velocity [km/s] in
the TEME (true equator, mean equinox) frame.

Error codes (same numbering as the reference code):
  1  mean eccentricity out of range (e >= 1 or e < -0.001)
  2  mean motion went negative or zero
  3  perturbed eccentricity out of range (deep space)
  4  semi-latus rectum < 0
  6  satellite has decayed (radius < 1 earth radius)
"""

from __future__ import annotations

import math

from .timeutil import gmst
from .tle import TLE, parse_tle

PI = math.pi
TWOPI = 2.0 * math.pi
DEG2RAD = PI / 180.0
X2O3 = 2.0 / 3.0

# WGS-72 gravity model
MU = 398600.8                     # km^3/s^2
RADIUS_EARTH_KM = 6378.135
XKE = 60.0 / math.sqrt(RADIUS_EARTH_KM ** 3 / MU)
TUMIN = 1.0 / XKE
J2 = 0.001082616
J3 = -0.00000253881
J4 = -0.00000165597
J3OJ2 = J3 / J2
VKMPERSEC = RADIUS_EARTH_KM * XKE / 60.0

ERROR_MESSAGES = {
    1: "mean eccentricity is outside 0 <= e < 1 (orbit has become hyperbolic or degenerate)",
    2: "mean motion is zero or negative (the drag model has broken down)",
    3: "perturbed eccentricity is outside 0 <= e <= 1",
    4: "semi-latus rectum is negative",
    6: "satellite has decayed (orbit radius below the Earth's surface)",
}


class SGP4Error(ArithmeticError):
    def __init__(self, code: int, tsince: float, detail: str = ""):
        self.code = code
        self.tsince = tsince
        msg = ERROR_MESSAGES.get(code, "propagation error")
        super().__init__(f"SGP4 error {code} at {tsince:.3f} min from epoch: {msg}{detail}")


class Satrec:
    """Initialised SGP4 state for one element set."""

    def __init__(self, tle: TLE):
        self.tle = tle
        self.satnum = tle.satnum
        self.name = tle.name
        self.jdsatepoch = tle.jd_epoch
        self.jdsatepochF = tle.jd_epoch_frac
        xpdotp = 1440.0 / TWOPI
        self.no_kozai = tle.mean_motion / xpdotp           # rad/min
        self.bstar = tle.bstar
        self.ndot = tle.ndot / (xpdotp * 1440.0)
        self.nddot = tle.nddot / (xpdotp * 1440.0 * 1440.0)
        self.inclo = tle.inclination * DEG2RAD
        self.nodeo = tle.raan * DEG2RAD
        self.argpo = tle.arg_perigee * DEG2RAD
        self.mo = tle.mean_anomaly * DEG2RAD
        self.ecco = tle.eccentricity
        self.error = 0
        # days since 1949 Dec 31 0h. Summed as one float, like the reference code, so the
        # deep-space lunar/solar phase angles round identically to the verification output.
        epoch = (self.jdsatepoch + self.jdsatepochF) - 2433281.5
        self._sgp4init(epoch)

    @classmethod
    def from_lines(cls, line1: str, line2: str, name: str = "", **kw) -> "Satrec":
        return cls(parse_tle(line1, line2, name, **kw))

    # ------------------------------------------------------------------ init
    def _initl(self, epoch):
        ecco, inclo = self.ecco, self.inclo
        eccsq = ecco * ecco
        omeosq = 1.0 - eccsq
        rteosq = math.sqrt(omeosq)
        cosio = math.cos(inclo)
        cosio2 = cosio * cosio

        # un-Kozai the mean motion (Brouwer mean motion)
        ak = (XKE / self.no_kozai) ** X2O3
        d1 = 0.75 * J2 * (3.0 * cosio2 - 1.0) / (rteosq * omeosq)
        del_ = d1 / (ak * ak)
        adel = ak * (1.0 - del_ * del_ - del_ * (1.0 / 3.0 + 134.0 * del_ * del_ / 81.0))
        del_ = d1 / (adel * adel)
        self.no_unkozai = self.no_kozai / (1.0 + del_)

        ao = (XKE / self.no_unkozai) ** X2O3
        sinio = math.sin(inclo)
        po = ao * omeosq
        con42 = 1.0 - 5.0 * cosio2
        self.con41 = -con42 - cosio2 - cosio2
        ainv = 1.0 / ao
        posq = po * po
        rp = ao * (1.0 - ecco)
        self.method = "n"
        self.gsto = gmst(epoch + 2433281.5)
        return ainv, ao, con42, cosio, cosio2, eccsq, omeosq, posq, rp, rteosq, sinio

    def _sgp4init(self, epoch):
        temp4 = 1.5e-12
        ss = 78.0 / RADIUS_EARTH_KM + 1.0
        qzms2ttemp = (120.0 - 78.0) / RADIUS_EARTH_KM
        qzms2t = qzms2ttemp ** 4

        self.isimp = 0
        self.method = "n"
        self.aycof = self.con41 = self.cc1 = self.cc4 = self.cc5 = 0.0
        self.d2 = self.d3 = self.d4 = self.delmo = self.eta = 0.0
        self.argpdot = self.omgcof = self.sinmao = self.t2cof = self.t3cof = 0.0
        self.t4cof = self.t5cof = self.x1mth2 = self.x7thm1 = self.mdot = 0.0
        self.nodedot = self.xlcof = self.xmcof = self.nodecf = 0.0
        self.irez = 0
        for k in ("d2201", "d2211", "d3210", "d3222", "d4410", "d4422", "d5220", "d5232",
                  "d5421", "d5433", "dedt", "del1", "del2", "del3", "didt", "dmdt", "dnodt",
                  "domdt", "e3", "ee2", "peo", "pgho", "pho", "pinco", "plo", "se2", "se3",
                  "sgh2", "sgh3", "sgh4", "sh2", "sh3", "si2", "si3", "sl2", "sl3", "sl4",
                  "xfact", "xgh2", "xgh3", "xgh4", "xh2", "xh3", "xi2", "xi3", "xl2", "xl3",
                  "xl4", "xlamo", "zmol", "zmos", "atime", "xli", "xni"):
            setattr(self, k, 0.0)

        (ainv, ao, con42, cosio, cosio2, eccsq, omeosq, posq, rp, rteosq,
         sinio) = self._initl(epoch)
        ecco, inclo, bstar = self.ecco, self.inclo, self.bstar
        no = self.no_unkozai
        self.error = 0

        if omeosq >= 0.0 or no >= 0.0:
            self.isimp = 0
            if rp < (220.0 / RADIUS_EARTH_KM + 1.0):
                self.isimp = 1
            sfour = ss
            qzms24 = qzms2t
            perige = (rp - 1.0) * RADIUS_EARTH_KM

            # for perigees below 156 km, s and qoms2t are altered
            if perige < 156.0:
                sfour = perige - 78.0
                if perige < 98.0:
                    sfour = 20.0
                qzms24temp = (120.0 - sfour) / RADIUS_EARTH_KM
                qzms24 = qzms24temp ** 4
                sfour = sfour / RADIUS_EARTH_KM + 1.0
            pinvsq = 1.0 / posq

            tsi = 1.0 / (ao - sfour)
            self.eta = ao * ecco * tsi
            etasq = self.eta * self.eta
            eeta = ecco * self.eta
            psisq = abs(1.0 - etasq)
            coef = qzms24 * tsi ** 4
            coef1 = coef / psisq ** 3.5
            cc2 = coef1 * no * (ao * (1.0 + 1.5 * etasq + eeta * (4.0 + etasq))
                                + 0.375 * J2 * tsi / psisq * self.con41
                                * (8.0 + 3.0 * etasq * (8.0 + etasq)))
            self.cc1 = bstar * cc2
            cc3 = 0.0
            if ecco > 1.0e-4:
                cc3 = -2.0 * coef * tsi * J3OJ2 * no * sinio / ecco
            self.x1mth2 = 1.0 - cosio2
            self.cc4 = 2.0 * no * coef1 * ao * omeosq * (
                self.eta * (2.0 + 0.5 * etasq) + ecco * (0.5 + 2.0 * etasq)
                - J2 * tsi / (ao * psisq) * (
                    -3.0 * self.con41 * (1.0 - 2.0 * eeta + etasq * (1.5 - 0.5 * eeta))
                    + 0.75 * self.x1mth2 * (2.0 * etasq - eeta * (1.0 + etasq))
                    * math.cos(2.0 * self.argpo)))
            self.cc5 = 2.0 * coef1 * ao * omeosq * (1.0 + 2.75 * (etasq + eeta) + eeta * etasq)
            cosio4 = cosio2 * cosio2
            temp1 = 1.5 * J2 * pinvsq * no
            temp2 = 0.5 * temp1 * J2 * pinvsq
            temp3 = -0.46875 * J4 * pinvsq * pinvsq * no
            self.mdot = (no + 0.5 * temp1 * rteosq * self.con41
                         + 0.0625 * temp2 * rteosq * (13.0 - 78.0 * cosio2 + 137.0 * cosio4))
            self.argpdot = (-0.5 * temp1 * con42
                            + 0.0625 * temp2 * (7.0 - 114.0 * cosio2 + 395.0 * cosio4)
                            + temp3 * (3.0 - 36.0 * cosio2 + 49.0 * cosio4))
            xhdot1 = -temp1 * cosio
            self.nodedot = xhdot1 + (0.5 * temp2 * (4.0 - 19.0 * cosio2)
                                     + 2.0 * temp3 * (3.0 - 7.0 * cosio2)) * cosio
            xpidot = self.argpdot + self.nodedot
            self.omgcof = bstar * cc3 * math.cos(self.argpo)
            self.xmcof = 0.0
            if ecco > 1.0e-4:
                self.xmcof = -X2O3 * coef * bstar / eeta
            self.nodecf = 3.5 * omeosq * xhdot1 * self.cc1
            self.t2cof = 1.5 * self.cc1
            if abs(cosio + 1.0) > 1.5e-12:
                self.xlcof = -0.25 * J3OJ2 * sinio * (3.0 + 5.0 * cosio) / (1.0 + cosio)
            else:
                self.xlcof = -0.25 * J3OJ2 * sinio * (3.0 + 5.0 * cosio) / temp4
            self.aycof = -0.5 * J3OJ2 * sinio
            delmotemp = 1.0 + self.eta * math.cos(self.mo)
            self.delmo = delmotemp ** 3
            self.sinmao = math.sin(self.mo)
            self.x7thm1 = 7.0 * cosio2 - 1.0

            # deep space initialisation
            if TWOPI / no >= 225.0:
                self.method = "d"
                self.isimp = 1
                tc = 0.0
                inclm = inclo
                ds = _dscom(epoch, ecco, self.argpo, tc, inclo, self.nodeo, no)
                for k in ("e3", "ee2", "peo", "pgho", "pho", "pinco", "plo", "se2", "se3",
                          "sgh2", "sgh3", "sgh4", "sh2", "sh3", "si2", "si3", "sl2", "sl3", "sl4",
                          "xgh2", "xgh3", "xgh4", "xh2", "xh3", "xi2", "xi3", "xl2", "xl3", "xl4",
                          "zmol", "zmos"):
                    setattr(self, k, ds[k])
                # (dpper with init='y' leaves the elements unchanged, so it is not called here)
                argpm = nodem = mm = 0.0
                res = _dsinit(ds["cosim"], ds["emsq"], self.argpo, ds["s1"], ds["s2"], ds["s3"],
                              ds["s4"], ds["s5"], ds["sinim"], ds["ss1"], ds["ss2"], ds["ss3"],
                              ds["ss4"], ds["ss5"], ds["sz1"], ds["sz3"], ds["sz11"], ds["sz13"],
                              ds["sz21"], ds["sz23"], ds["sz31"], ds["sz33"], 0.0, tc, self.gsto,
                              self.mo, self.mdot, no, self.nodeo, self.nodedot, xpidot,
                              ds["z1"], ds["z3"], ds["z11"], ds["z13"], ds["z21"], ds["z23"],
                              ds["z31"], ds["z33"], ecco, eccsq, ds["em"], argpm, inclm, mm,
                              ds["nm"], nodem)
                for k, v in res.items():
                    setattr(self, k, v)
                self._ds_state = (self.atime, self.xli, self.xni)

            # coefficients for the full (non-simplified) drag model
            if self.isimp != 1:
                cc1sq = self.cc1 * self.cc1
                self.d2 = 4.0 * ao * tsi * cc1sq
                temp = self.d2 * tsi * self.cc1 / 3.0
                self.d3 = (17.0 * ao + sfour) * temp
                self.d4 = 0.5 * temp * ao * tsi * (221.0 * ao + 31.0 * sfour) * self.cc1
                self.t3cof = self.d2 + 2.0 * cc1sq
                self.t4cof = 0.25 * (3.0 * self.d3 + self.cc1 * (12.0 * self.d2 + 10.0 * cc1sq))
                self.t5cof = 0.2 * (3.0 * self.d4 + 12.0 * self.cc1 * self.d3 + 6.0 * self.d2 * self.d2
                                    + 15.0 * cc1sq * (2.0 * self.d2 + cc1sq))

        # the reference code propagates to t=0 once to flag invalid elements early
        try:
            self.propagate(0.0)
        except SGP4Error as e:
            self.error = e.code

    # ------------------------------------------------------------- propagate
    def propagate(self, tsince: float):
        """Position [km] and velocity [km/s] in TEME, `tsince` minutes after epoch.

        Raises SGP4Error on an invalid or decayed state.
        """
        temp4 = 1.5e-12
        t = float(tsince)
        if not math.isfinite(t):
            raise ValueError(f"time since epoch must be finite, got {tsince!r}")
        if abs(t) > 1.0e8:
            # ~190 years: far outside any meaningful use, and the deep-space resonance
            # integrator's cost grows linearly with |t|
            raise ValueError(f"time since epoch {t:g} min is beyond +/-1e8 minutes")

        # secular gravity and atmospheric drag
        xmdf = self.mo + self.mdot * t
        argpdf = self.argpo + self.argpdot * t
        nodedf = self.nodeo + self.nodedot * t
        argpm = argpdf
        mm = xmdf
        t2 = t * t
        nodem = nodedf + self.nodecf * t2
        tempa = 1.0 - self.cc1 * t
        tempe = self.bstar * self.cc4 * t
        templ = self.t2cof * t2

        if self.isimp != 1:
            delomg = self.omgcof * t
            delmtemp = 1.0 + self.eta * math.cos(xmdf)
            delm = self.xmcof * (delmtemp ** 3 - self.delmo)
            temp = delomg + delm
            mm = xmdf + temp
            argpm = argpdf - temp
            t3 = t2 * t
            t4 = t3 * t
            tempa = tempa - self.d2 * t2 - self.d3 * t3 - self.d4 * t4
            tempe = tempe + self.bstar * self.cc5 * (math.sin(mm) - self.sinmao)
            templ = templ + self.t3cof * t3 + t4 * (self.t4cof + t * self.t5cof)

        nm = self.no_unkozai
        em = self.ecco
        inclm = self.inclo
        if self.method == "d":
            tc = t
            (atime, em, argpm, inclm, xli, mm, xni, nodem, dndt, nm) = _dspace(
                self, t, tc, em, argpm, inclm, mm, nodem, nm)
            # one attribute, one atomic store: concurrent callers (the threaded server)
            # always see a consistent integrator checkpoint
            self._ds_state = (atime, xli, xni)

        if nm <= 0.0:
            raise SGP4Error(2, t)
        # Guard beyond the reference code: once the drag polynomial drives the semi-major
        # axis scale `tempa` through zero, am = a0*tempa^2 starts growing again and the
        # model returns an absurd, ever-larger "orbit" for a satellite that has long since
        # re-entered. Physically that object decayed before this time.
        if tempa <= 0.0:
            raise SGP4Error(6, t, " (drag model: semi-major axis collapsed)")
        am = (XKE / nm) ** X2O3 * tempa * tempa
        nm = XKE / am ** 1.5
        em = em - tempe

        if em >= 1.0 or em < -0.001:
            raise SGP4Error(1, t, f" (e = {em:.6f})")
        if em < 1.0e-6:
            em = 1.0e-6
        mm = mm + self.no_unkozai * templ
        xlm = mm + argpm + nodem
        nodem = math.fmod(nodem, TWOPI)
        argpm = math.fmod(argpm, TWOPI)
        xlm = math.fmod(xlm, TWOPI)
        mm = math.fmod(xlm - argpm - nodem, TWOPI)

        sinim = math.sin(inclm)
        cosim = math.cos(inclm)

        # lunar-solar periodics
        ep = em
        xincp = inclm
        argpp = argpm
        nodep = nodem
        mp = mm
        sinip = sinim
        cosip = cosim
        aycof, xlcof = self.aycof, self.xlcof
        con41, x1mth2, x7thm1 = self.con41, self.x1mth2, self.x7thm1
        if self.method == "d":
            ep, xincp, nodep, argpp, mp = _dpper(self, t, False, ep, xincp, nodep, argpp, mp)
            if xincp < 0.0:
                xincp = -xincp
                nodep = nodep + PI
                argpp = argpp - PI
            if ep < 0.0 or ep > 1.0:
                raise SGP4Error(3, t, f" (e = {ep:.6f})")

            sinip = math.sin(xincp)
            cosip = math.cos(xincp)
            aycof = -0.5 * J3OJ2 * sinip
            if abs(cosip + 1.0) > 1.5e-12:
                xlcof = -0.25 * J3OJ2 * sinip * (3.0 + 5.0 * cosip) / (1.0 + cosip)
            else:
                xlcof = -0.25 * J3OJ2 * sinip * (3.0 + 5.0 * cosip) / temp4

        # long period periodics
        axnl = ep * math.cos(argpp)
        temp = 1.0 / (am * (1.0 - ep * ep))
        aynl = ep * math.sin(argpp) + temp * aycof
        xl = mp + argpp + nodep + temp * xlcof * axnl

        # Kepler's equation (in the equinoctial-like variables)
        u = math.fmod(xl - nodep, TWOPI)
        eo1 = u
        tem5 = 9999.9
        ktr = 1
        sineo1 = coseo1 = 0.0
        while abs(tem5) >= 1.0e-12 and ktr <= 10:
            sineo1 = math.sin(eo1)
            coseo1 = math.cos(eo1)
            tem5 = 1.0 - coseo1 * axnl - sineo1 * aynl
            tem5 = (u - aynl * coseo1 + axnl * sineo1 - eo1) / tem5
            if abs(tem5) >= 0.95:
                tem5 = 0.95 if tem5 > 0.0 else -0.95
            eo1 = eo1 + tem5
            ktr += 1

        # short period periodics
        ecose = axnl * coseo1 + aynl * sineo1
        esine = axnl * sineo1 - aynl * coseo1
        el2 = axnl * axnl + aynl * aynl
        pl = am * (1.0 - el2)
        if pl < 0.0:
            raise SGP4Error(4, t, f" (p = {pl:.6f})")
        rl = am * (1.0 - ecose)
        rdotl = math.sqrt(am) * esine / rl
        rvdotl = math.sqrt(pl) / rl
        betal = math.sqrt(1.0 - el2)
        temp = esine / (1.0 + betal)
        sinu = am / rl * (sineo1 - aynl - axnl * temp)
        cosu = am / rl * (coseo1 - axnl + aynl * temp)
        su = math.atan2(sinu, cosu)
        sin2u = (cosu + cosu) * sinu
        cos2u = 1.0 - 2.0 * sinu * sinu
        temp = 1.0 / pl
        temp1 = 0.5 * J2 * temp
        temp2 = temp1 * temp

        if self.method == "d":
            cosisq = cosip * cosip
            con41 = 3.0 * cosisq - 1.0
            x1mth2 = 1.0 - cosisq
            x7thm1 = 7.0 * cosisq - 1.0

        mrt = rl * (1.0 - 1.5 * temp2 * betal * con41) + 0.5 * temp1 * x1mth2 * cos2u
        su = su - 0.25 * temp2 * x7thm1 * sin2u
        xnode = nodep + 1.5 * temp2 * cosip * sin2u
        xinc = xincp + 1.5 * temp2 * cosip * sinip * cos2u
        mvt = rdotl - nm * temp1 * x1mth2 * sin2u / XKE
        rvdot = rvdotl + nm * temp1 * (x1mth2 * cos2u + 1.5 * con41) / XKE

        sinsu = math.sin(su)
        cossu = math.cos(su)
        snod = math.sin(xnode)
        cnod = math.cos(xnode)
        sini = math.sin(xinc)
        cosi = math.cos(xinc)
        xmx = -snod * cosi
        xmy = cnod * cosi
        ux = xmx * sinsu + cnod * cossu
        uy = xmy * sinsu + snod * cossu
        uz = sini * sinsu
        vx = xmx * cossu - cnod * sinsu
        vy = xmy * cossu - snod * sinsu
        vz = sini * cossu

        r = (mrt * ux * RADIUS_EARTH_KM, mrt * uy * RADIUS_EARTH_KM, mrt * uz * RADIUS_EARTH_KM)
        v = ((mvt * ux + rvdot * vx) * VKMPERSEC,
             (mvt * uy + rvdot * vy) * VKMPERSEC,
             (mvt * uz + rvdot * vz) * VKMPERSEC)
        if mrt < 1.0:
            raise SGP4Error(6, t, f" (r = {mrt * RADIUS_EARTH_KM:.1f} km)")
        return r, v

    def minutes_since_epoch(self, jd: float, fr: float = 0.0) -> float:
        return ((jd - self.jdsatepoch) + (fr - self.jdsatepochF)) * 1440.0

    def at(self, jd: float, fr: float = 0.0):
        """TEME position/velocity at a (whole, fraction) Julian date."""
        return self.propagate(self.minutes_since_epoch(jd, fr))

    @property
    def deep_space(self) -> bool:
        return self.method == "d"

    @property
    def period_minutes(self) -> float:
        return TWOPI / self.no_unkozai

    @property
    def perigee_km(self) -> float:
        a = (XKE / self.no_unkozai) ** X2O3
        return (a * (1.0 - self.ecco) - 1.0) * RADIUS_EARTH_KM

    @property
    def apogee_km(self) -> float:
        a = (XKE / self.no_unkozai) ** X2O3
        return (a * (1.0 + self.ecco) - 1.0) * RADIUS_EARTH_KM


# ---------------------------------------------------------------------------
# Deep-space helpers (lunar-solar perturbations and resonances)
# ---------------------------------------------------------------------------

def _dscom(epoch, ep, argpp, tc, inclp, nodep, np_):
    """Lunar and solar perturbation coefficients (shared by init and dpper)."""
    zes = 0.01675
    zel = 0.05490
    c1ss = 2.9864797e-6
    c1l = 4.7968065e-7
    zsinis = 0.39785416
    zcosis = 0.91744867
    zcosgs = 0.1945905
    zsings = -0.98088458

    nm = np_
    em = ep
    snodm = math.sin(nodep)
    cnodm = math.cos(nodep)
    sinomm = math.sin(argpp)
    cosomm = math.cos(argpp)
    sinim = math.sin(inclp)
    cosim = math.cos(inclp)
    emsq = em * em
    betasq = 1.0 - emsq
    rtemsq = math.sqrt(betasq)

    day = epoch + 18261.5 + tc / 1440.0
    xnodce = math.fmod(4.5236020 - 9.2422029e-4 * day, TWOPI)
    stem = math.sin(xnodce)
    ctem = math.cos(xnodce)
    zcosil = 0.91375164 - 0.03568096 * ctem
    zsinil = math.sqrt(1.0 - zcosil * zcosil)
    zsinhl = 0.089683511 * stem / zsinil
    zcoshl = math.sqrt(1.0 - zsinhl * zsinhl)
    gam = 5.8351514 + 0.0019443680 * day
    zx = 0.39785416 * stem / zsinil
    zy = zcoshl * ctem + 0.91744867 * zsinhl * stem
    zx = math.atan2(zx, zy)
    zx = gam + zx - xnodce
    zcosgl = math.cos(zx)
    zsingl = math.sin(zx)

    zcosg = zcosgs
    zsing = zsings
    zcosi = zcosis
    zsini = zsinis
    zcosh = cnodm
    zsinh = snodm
    cc = c1ss
    xnoi = 1.0 / nm

    out = {}
    for lsflg in (1, 2):
        a1 = zcosg * zcosh + zsing * zcosi * zsinh
        a3 = -zsing * zcosh + zcosg * zcosi * zsinh
        a7 = -zcosg * zsinh + zsing * zcosi * zcosh
        a8 = zsing * zsini
        a9 = zsing * zsinh + zcosg * zcosi * zcosh
        a10 = zcosg * zsini
        a2 = cosim * a7 + sinim * a8
        a4 = cosim * a9 + sinim * a10
        a5 = -sinim * a7 + cosim * a8
        a6 = -sinim * a9 + cosim * a10

        x1 = a1 * cosomm + a2 * sinomm
        x2 = a3 * cosomm + a4 * sinomm
        x3 = -a1 * sinomm + a2 * cosomm
        x4 = -a3 * sinomm + a4 * cosomm
        x5 = a5 * sinomm
        x6 = a6 * sinomm
        x7 = a5 * cosomm
        x8 = a6 * cosomm

        z31 = 12.0 * x1 * x1 - 3.0 * x3 * x3
        z32 = 24.0 * x1 * x2 - 6.0 * x3 * x4
        z33 = 12.0 * x2 * x2 - 3.0 * x4 * x4
        z1 = 3.0 * (a1 * a1 + a2 * a2) + z31 * emsq
        z2 = 6.0 * (a1 * a3 + a2 * a4) + z32 * emsq
        z3 = 3.0 * (a3 * a3 + a4 * a4) + z33 * emsq
        z11 = -6.0 * a1 * a5 + emsq * (-24.0 * x1 * x7 - 6.0 * x3 * x5)
        z12 = (-6.0 * (a1 * a6 + a3 * a5)
               + emsq * (-24.0 * (x2 * x7 + x1 * x8) - 6.0 * (x3 * x6 + x4 * x5)))
        z13 = -6.0 * a3 * a6 + emsq * (-24.0 * x2 * x8 - 6.0 * x4 * x6)
        z21 = 6.0 * a2 * a5 + emsq * (24.0 * x1 * x5 - 6.0 * x3 * x7)
        z22 = (6.0 * (a4 * a5 + a2 * a6)
               + emsq * (24.0 * (x2 * x5 + x1 * x6) - 6.0 * (x4 * x7 + x3 * x8)))
        z23 = 6.0 * a4 * a6 + emsq * (24.0 * x2 * x6 - 6.0 * x4 * x8)
        z1 = z1 + z1 + betasq * z31
        z2 = z2 + z2 + betasq * z32
        z3 = z3 + z3 + betasq * z33
        s3 = cc * xnoi
        s2 = -0.5 * s3 / rtemsq
        s4 = s3 * rtemsq
        s1 = -15.0 * em * s4
        s5 = x1 * x3 + x2 * x4
        s6 = x2 * x3 + x1 * x4
        s7 = x2 * x4 - x1 * x3

        if lsflg == 1:  # solar terms done; set up lunar
            out.update(ss1=s1, ss2=s2, ss3=s3, ss4=s4, ss5=s5, ss6=s6, ss7=s7,
                       sz1=z1, sz2=z2, sz3=z3, sz11=z11, sz12=z12, sz13=z13,
                       sz21=z21, sz22=z22, sz23=z23, sz31=z31, sz32=z32, sz33=z33)
            zcosg = zcosgl
            zsing = zsingl
            zcosi = zcosil
            zsini = zsinil
            zcosh = zcoshl * cnodm + zsinhl * snodm
            zsinh = snodm * zcoshl - cnodm * zsinhl
            cc = c1l

    zmol = math.fmod(4.7199672 + 0.22997150 * day - gam, TWOPI)
    zmos = math.fmod(6.2565837 + 0.017201977 * day, TWOPI)
    o = out
    # solar periodic coefficients
    o["se2"] = 2.0 * o["ss1"] * o["ss6"]
    o["se3"] = 2.0 * o["ss1"] * o["ss7"]
    o["si2"] = 2.0 * o["ss2"] * o["sz12"]
    o["si3"] = 2.0 * o["ss2"] * (o["sz13"] - o["sz11"])
    o["sl2"] = -2.0 * o["ss3"] * o["sz2"]
    o["sl3"] = -2.0 * o["ss3"] * (o["sz3"] - o["sz1"])
    o["sl4"] = -2.0 * o["ss3"] * (-21.0 - 9.0 * emsq) * zes
    o["sgh2"] = 2.0 * o["ss4"] * o["sz32"]
    o["sgh3"] = 2.0 * o["ss4"] * (o["sz33"] - o["sz31"])
    o["sgh4"] = -18.0 * o["ss4"] * zes
    o["sh2"] = -2.0 * o["ss2"] * o["sz22"]
    o["sh3"] = -2.0 * o["ss2"] * (o["sz23"] - o["sz21"])
    # lunar periodic coefficients
    o["ee2"] = 2.0 * s1 * s6
    o["e3"] = 2.0 * s1 * s7
    o["xi2"] = 2.0 * s2 * z12
    o["xi3"] = 2.0 * s2 * (z13 - z11)
    o["xl2"] = -2.0 * s3 * z2
    o["xl3"] = -2.0 * s3 * (z3 - z1)
    o["xl4"] = -2.0 * s3 * (-21.0 - 9.0 * emsq) * zel
    o["xgh2"] = 2.0 * s4 * z32
    o["xgh3"] = 2.0 * s4 * (z33 - z31)
    o["xgh4"] = -18.0 * s4 * zel
    o["xh2"] = -2.0 * s2 * z22
    o["xh3"] = -2.0 * s2 * (z23 - z21)
    o.update(s1=s1, s2=s2, s3=s3, s4=s4, s5=s5, s6=s6, s7=s7,
             z1=z1, z2=z2, z3=z3, z11=z11, z12=z12, z13=z13, z21=z21, z22=z22, z23=z23,
             z31=z31, z32=z32, z33=z33,
             sinim=sinim, cosim=cosim, emsq=emsq, em=em, nm=nm, zmol=zmol, zmos=zmos,
             peo=0.0, pinco=0.0, plo=0.0, pgho=0.0, pho=0.0)
    return o


def _dpper(s: Satrec, t, init, ep, inclp, nodep, argpp, mp):
    """Lunar-solar long-period periodics, with the Lyddane fix for low inclination."""
    zns = 1.19459e-5
    zes = 0.01675
    znl = 1.5835218e-4
    zel = 0.05490

    zm = s.zmos if init else s.zmos + zns * t
    zf = zm + 2.0 * zes * math.sin(zm)
    sinzf = math.sin(zf)
    f2 = 0.5 * sinzf * sinzf - 0.25
    f3 = -0.5 * sinzf * math.cos(zf)
    ses = s.se2 * f2 + s.se3 * f3
    sis = s.si2 * f2 + s.si3 * f3
    sls = s.sl2 * f2 + s.sl3 * f3 + s.sl4 * sinzf
    sghs = s.sgh2 * f2 + s.sgh3 * f3 + s.sgh4 * sinzf
    shs = s.sh2 * f2 + s.sh3 * f3

    zm = s.zmol if init else s.zmol + znl * t
    zf = zm + 2.0 * zel * math.sin(zm)
    sinzf = math.sin(zf)
    f2 = 0.5 * sinzf * sinzf - 0.25
    f3 = -0.5 * sinzf * math.cos(zf)
    sel = s.ee2 * f2 + s.e3 * f3
    sil = s.xi2 * f2 + s.xi3 * f3
    sll = s.xl2 * f2 + s.xl3 * f3 + s.xl4 * sinzf
    sghl = s.xgh2 * f2 + s.xgh3 * f3 + s.xgh4 * sinzf
    shll = s.xh2 * f2 + s.xh3 * f3

    pe = ses + sel
    pinc = sis + sil
    pl = sls + sll
    pgh = sghs + sghl
    ph = shs + shll

    if not init:
        pe = pe - s.peo
        pinc = pinc - s.pinco
        pl = pl - s.plo
        pgh = pgh - s.pgho
        ph = ph - s.pho
        inclp = inclp + pinc
        ep = ep + pe
        sinip = math.sin(inclp)
        cosip = math.cos(inclp)

        if inclp >= 0.2:
            ph = ph / sinip
            pgh = pgh - cosip * ph
            argpp = argpp + pgh
            nodep = nodep + ph
            mp = mp + pl
        else:
            # Lyddane modification: apply periodics in non-singular variables
            sinop = math.sin(nodep)
            cosop = math.cos(nodep)
            alfdp = sinip * sinop
            betdp = sinip * cosop
            dalf = ph * cosop + pinc * cosip * sinop
            dbet = -ph * sinop + pinc * cosip * cosop
            alfdp = alfdp + dalf
            betdp = betdp + dbet
            nodep = math.fmod(nodep, TWOPI)
            xls = mp + argpp + cosip * nodep
            dls = pl + pgh - pinc * nodep * sinip
            xls = xls + dls
            xnoh = nodep
            nodep = math.atan2(alfdp, betdp)
            if abs(xnoh - nodep) > PI:
                if nodep < xnoh:
                    nodep = nodep + TWOPI
                else:
                    nodep = nodep - TWOPI
            mp = mp + pl
            argpp = xls - mp - cosip * nodep
    return ep, inclp, nodep, argpp, mp


def _dsinit(cosim, emsq, argpo, s1, s2, s3, s4, s5, sinim, ss1, ss2, ss3, ss4, ss5,
            sz1, sz3, sz11, sz13, sz21, sz23, sz31, sz33, t, tc, gsto, mo, mdot, no,
            nodeo, nodedot, xpidot, z1, z3, z11, z13, z21, z23, z31, z33,
            ecco, eccsq, em, argpm, inclm, mm, nm, nodem):
    """Deep-space secular rates and resonance setup."""
    q22 = 1.7891679e-6
    q31 = 2.1460748e-6
    q33 = 2.2123015e-7
    root22 = 1.7891679e-6
    root44 = 7.3636953e-9
    root54 = 2.1765803e-9
    rptim = 4.37526908801129966e-3   # earth rotation rate, rad/min
    root32 = 3.7393792e-7
    root52 = 1.1428639e-7
    znl = 1.5835218e-4
    zns = 1.19459e-5

    res = {}
    irez = 0
    if 0.0034906585 < nm < 0.0052359877:
        irez = 1          # ~24h synchronous
    if 8.26e-3 <= nm <= 9.24e-3 and em >= 0.5:
        irez = 2          # ~12h, eccentric (Molniya)

    # solar terms
    ses = ss1 * zns * ss5
    sis = ss2 * zns * (sz11 + sz13)
    sls = -zns * ss3 * (sz1 + sz3 - 14.0 - 6.0 * emsq)
    sghs = ss4 * zns * (sz31 + sz33 - 6.0)
    shs = -zns * ss2 * (sz21 + sz23)
    if inclm < 5.2359877e-2 or inclm > PI - 5.2359877e-2:
        shs = 0.0
    if sinim != 0.0:
        shs = shs / sinim
    sgs = sghs - cosim * shs

    # lunar terms
    dedt = ses + s1 * znl * s5
    didt = sis + s2 * znl * (z11 + z13)
    dmdt = sls - znl * s3 * (z1 + z3 - 14.0 - 6.0 * emsq)
    sghl = s4 * znl * (z31 + z33 - 6.0)
    shll = -znl * s2 * (z21 + z23)
    if inclm < 5.2359877e-2 or inclm > PI - 5.2359877e-2:
        shll = 0.0
    domdt = sgs + sghl
    dnodt = shs
    if sinim != 0.0:
        domdt = domdt - cosim / sinim * shll
        dnodt = dnodt + shll / sinim

    dndt = 0.0
    theta = math.fmod(gsto + tc * rptim, TWOPI)
    em = em + dedt * t
    inclm = inclm + didt * t
    argpm = argpm + domdt * t
    nodem = nodem + dnodt * t
    mm = mm + dmdt * t

    d = dict(d2201=0.0, d2211=0.0, d3210=0.0, d3222=0.0, d4410=0.0, d4422=0.0,
             d5220=0.0, d5232=0.0, d5421=0.0, d5433=0.0, del1=0.0, del2=0.0, del3=0.0,
             xfact=0.0, xlamo=0.0, xli=0.0, xni=0.0, atime=0.0)

    if irez != 0:
        aonv = (nm / XKE) ** X2O3

        if irez == 2:   # geopotential resonance for 12-hour orbits
            cosisq = cosim * cosim
            emo = em
            em = ecco
            emsqo = emsq
            emsq = eccsq
            eoc = em * emsq
            g201 = -0.306 - (em - 0.64) * 0.440
            if em <= 0.65:
                g211 = 3.616 - 13.2470 * em + 16.2900 * emsq
                g310 = -19.302 + 117.3900 * em - 228.4190 * emsq + 156.5910 * eoc
                g322 = -18.9068 + 109.7927 * em - 214.6334 * emsq + 146.5816 * eoc
                g410 = -41.122 + 242.6940 * em - 471.0940 * emsq + 313.9530 * eoc
                g422 = -146.407 + 841.8800 * em - 1629.014 * emsq + 1083.4350 * eoc
                g520 = -532.114 + 3017.977 * em - 5740.032 * emsq + 3708.2760 * eoc
            else:
                g211 = -72.099 + 331.819 * em - 508.738 * emsq + 266.724 * eoc
                g310 = -346.844 + 1582.851 * em - 2415.925 * emsq + 1246.113 * eoc
                g322 = -342.585 + 1554.908 * em - 2366.899 * emsq + 1215.972 * eoc
                g410 = -1052.797 + 4758.686 * em - 7193.992 * emsq + 3651.957 * eoc
                g422 = -3581.690 + 16178.110 * em - 24462.770 * emsq + 12422.520 * eoc
                if em > 0.715:
                    g520 = -5149.66 + 29936.92 * em - 54087.36 * emsq + 31324.56 * eoc
                else:
                    g520 = 1464.74 - 4664.75 * em + 3763.64 * emsq
            if em < 0.7:
                g533 = -919.22770 + 4988.6100 * em - 9064.7700 * emsq + 5542.21 * eoc
                g521 = -822.71072 + 4568.6173 * em - 8491.4146 * emsq + 5337.524 * eoc
                g532 = -853.66600 + 4690.2500 * em - 8624.7700 * emsq + 5341.4 * eoc
            else:
                g533 = -37995.780 + 161616.52 * em - 229838.20 * emsq + 109377.94 * eoc
                g521 = -51752.104 + 218913.95 * em - 309468.16 * emsq + 146349.42 * eoc
                g532 = -40023.880 + 170470.89 * em - 242699.48 * emsq + 115605.82 * eoc

            sini2 = sinim * sinim
            f220 = 0.75 * (1.0 + 2.0 * cosim + cosisq)
            f221 = 1.5 * sini2
            f321 = 1.875 * sinim * (1.0 - 2.0 * cosim - 3.0 * cosisq)
            f322 = -1.875 * sinim * (1.0 + 2.0 * cosim - 3.0 * cosisq)
            f441 = 35.0 * sini2 * f220
            f442 = 39.3750 * sini2 * sini2
            f522 = 9.84375 * sinim * (sini2 * (1.0 - 2.0 * cosim - 5.0 * cosisq)
                                      + 0.33333333 * (-2.0 + 4.0 * cosim + 6.0 * cosisq))
            f523 = sinim * (4.92187512 * sini2 * (-2.0 - 4.0 * cosim + 10.0 * cosisq)
                            + 6.56250012 * (1.0 + 2.0 * cosim - 3.0 * cosisq))
            f542 = 29.53125 * sinim * (2.0 - 8.0 * cosim + cosisq * (-12.0 + 8.0 * cosim + 10.0 * cosisq))
            f543 = 29.53125 * sinim * (-2.0 - 8.0 * cosim + cosisq * (12.0 + 8.0 * cosim - 10.0 * cosisq))
            xno2 = nm * nm
            ainv2 = aonv * aonv
            temp1 = 3.0 * xno2 * ainv2
            temp = temp1 * root22
            d["d2201"] = temp * f220 * g201
            d["d2211"] = temp * f221 * g211
            temp1 = temp1 * aonv
            temp = temp1 * root32
            d["d3210"] = temp * f321 * g310
            d["d3222"] = temp * f322 * g322
            temp1 = temp1 * aonv
            temp = 2.0 * temp1 * root44
            d["d4410"] = temp * f441 * g410
            d["d4422"] = temp * f442 * g422
            temp1 = temp1 * aonv
            temp = temp1 * root52
            d["d5220"] = temp * f522 * g520
            d["d5232"] = temp * f523 * g532
            temp = 2.0 * temp1 * root54
            d["d5421"] = temp * f542 * g521
            d["d5433"] = temp * f543 * g533
            d["xlamo"] = math.fmod(mo + nodeo + nodeo - theta - theta, TWOPI)
            d["xfact"] = mdot + dmdt + 2.0 * (nodedot + dnodt - rptim) - no
            em = emo
            emsq = emsqo

        if irez == 1:   # synchronous resonance
            g200 = 1.0 + emsq * (-2.5 + 0.8125 * emsq)
            g310 = 1.0 + 2.0 * emsq
            g300 = 1.0 + emsq * (-6.0 + 6.60937 * emsq)
            f220 = 0.75 * (1.0 + cosim) * (1.0 + cosim)
            f311 = 0.9375 * sinim * sinim * (1.0 + 3.0 * cosim) - 0.75 * (1.0 + cosim)
            f330 = 1.0 + cosim
            f330 = 1.875 * f330 * f330 * f330
            del1 = 3.0 * nm * nm * aonv * aonv
            d["del2"] = 2.0 * del1 * f220 * g200 * q22
            d["del3"] = 3.0 * del1 * f330 * g300 * q33 * aonv
            d["del1"] = del1 * f311 * g310 * q31 * aonv
            d["xlamo"] = math.fmod(mo + nodeo + argpo - theta, TWOPI)
            d["xfact"] = mdot + xpidot - rptim + dmdt + domdt + dnodt - no

        d["xli"] = d["xlamo"]
        d["xni"] = no
        d["atime"] = 0.0
        nm = no + dndt

    res.update(d)
    res.update(irez=irez, dedt=dedt, didt=didt, dmdt=dmdt, dnodt=dnodt, domdt=domdt)
    return res


def _dspace(s: Satrec, t, tc, em, argpm, inclm, mm, nodem, nm):
    """Deep-space secular effects and resonance integration (fixed 720-min Euler-Maclaurin steps)."""
    fasx2 = 0.13130908
    fasx4 = 2.8843198
    fasx6 = 0.37448087
    g22 = 5.7686396
    g32 = 0.95240898
    g44 = 1.8014998
    g52 = 1.0508330
    g54 = 4.4108898
    rptim = 4.37526908801129966e-3
    stepp = 720.0
    stepn = -720.0
    step2 = 259200.0

    dndt = 0.0
    theta = math.fmod(s.gsto + tc * rptim, TWOPI)
    em = em + s.dedt * t
    inclm = inclm + s.didt * t
    argpm = argpm + s.domdt * t
    nodem = nodem + s.dnodt * t
    mm = mm + s.dmdt * t

    atime, xli, xni = s._ds_state      # consistent snapshot (see Satrec.propagate)
    ft = 0.0
    if s.irez != 0:
        # restart from epoch if the request goes backwards past the integrator state
        if atime == 0.0 or t * atime <= 0.0 or abs(t) < abs(atime):
            atime = 0.0
            xni = s.no_unkozai
            xli = s.xlamo
        delt = stepp if t > 0.0 else stepn

        while True:
            if s.irez != 2:
                xndt = (s.del1 * math.sin(xli - fasx2) + s.del2 * math.sin(2.0 * (xli - fasx4))
                        + s.del3 * math.sin(3.0 * (xli - fasx6)))
                xldot = xni + s.xfact
                xnddt = (s.del1 * math.cos(xli - fasx2) + 2.0 * s.del2 * math.cos(2.0 * (xli - fasx4))
                         + 3.0 * s.del3 * math.cos(3.0 * (xli - fasx6)))
                xnddt = xnddt * xldot
            else:
                xomi = s.argpo + s.argpdot * atime
                x2omi = xomi + xomi
                x2li = xli + xli
                xndt = (s.d2201 * math.sin(x2omi + xli - g22) + s.d2211 * math.sin(xli - g22)
                        + s.d3210 * math.sin(xomi + xli - g32) + s.d3222 * math.sin(-xomi + xli - g32)
                        + s.d4410 * math.sin(x2omi + x2li - g44) + s.d4422 * math.sin(x2li - g44)
                        + s.d5220 * math.sin(xomi + xli - g52) + s.d5232 * math.sin(-xomi + xli - g52)
                        + s.d5421 * math.sin(xomi + x2li - g54) + s.d5433 * math.sin(-xomi + x2li - g54))
                xldot = xni + s.xfact
                xnddt = (s.d2201 * math.cos(x2omi + xli - g22) + s.d2211 * math.cos(xli - g22)
                         + s.d3210 * math.cos(xomi + xli - g32) + s.d3222 * math.cos(-xomi + xli - g32)
                         + s.d5220 * math.cos(xomi + xli - g52) + s.d5232 * math.cos(-xomi + xli - g52)
                         + 2.0 * (s.d4410 * math.cos(x2omi + x2li - g44) + s.d4422 * math.cos(x2li - g44)
                                  + s.d5421 * math.cos(xomi + x2li - g54)
                                  + s.d5433 * math.cos(-xomi + x2li - g54)))
                xnddt = xnddt * xldot

            if abs(t - atime) >= stepp:
                xli = xli + xldot * delt + xndt * step2
                xni = xni + xndt * delt + xnddt * step2
                atime = atime + delt
            else:
                ft = t - atime
                break

        nm = xni + xndt * ft + xnddt * ft * ft * 0.5
        xl = xli + xldot * ft + xndt * ft * ft * 0.5
        if s.irez != 1:
            mm = xl - 2.0 * nodem + 2.0 * theta
        else:
            mm = xl - nodem - argpm + theta
        dndt = nm - s.no_unkozai
        nm = s.no_unkozai + dndt

    return atime, em, argpm, inclm, xli, mm, xni, nodem, dndt, nm
