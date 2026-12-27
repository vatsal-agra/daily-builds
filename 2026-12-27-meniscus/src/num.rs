//! One scalar trait, two implementations: plain `f64`, and dual numbers that carry exact
//! first derivatives with respect to N inputs. All ray code is generic over it.
use std::ops::{Add, AddAssign, Div, Mul, Neg, Sub};

pub trait Num:
    Copy
    + Add<Output = Self>
    + Sub<Output = Self>
    + Mul<Output = Self>
    + Div<Output = Self>
    + Neg<Output = Self>
    + AddAssign
    + Add<f64, Output = Self>
    + Sub<f64, Output = Self>
    + Mul<f64, Output = Self>
{
    fn c(v: f64) -> Self;
    fn v(self) -> f64;
    fn sqrt(self) -> Self;
    fn is_const(self) -> bool;
    fn abs(self) -> Self {
        if self.v() < 0.0 { -self } else { self }
    }
}

impl Num for f64 {
    #[inline]
    fn c(v: f64) -> f64 { v }
    #[inline]
    fn v(self) -> f64 { self }
    #[inline]
    fn sqrt(self) -> f64 { f64::sqrt(self) }
    #[inline]
    fn is_const(self) -> bool { true }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Dual<const N: usize> {
    pub v: f64,
    pub d: [f64; N],
}

impl<const N: usize> Dual<N> {
    pub fn var(v: f64, i: usize) -> Self {
        let mut d = [0.0; N];
        d[i] = 1.0;
        Dual { v, d }
    }
    /// Combine two derivative arrays: a·x + b·y.
    #[inline(always)]
    fn mix(v: f64, a: f64, x: &[f64; N], b: f64, y: &[f64; N]) -> Self {
        let mut d = [0.0; N];
        for i in 0..N {
            d[i] = a * x[i] + b * y[i];
        }
        Dual { v, d }
    }
    #[inline(always)]
    fn scale(v: f64, a: f64, x: &[f64; N]) -> Self {
        let mut d = [0.0; N];
        for i in 0..N {
            d[i] = a * x[i];
        }
        Dual { v, d }
    }
}

impl<const N: usize> Num for Dual<N> {
    #[inline]
    fn c(v: f64) -> Self { Dual { v, d: [0.0; N] } }
    #[inline]
    fn v(self) -> f64 { self.v }
    #[inline]
    fn sqrt(self) -> Self {
        let s = self.v.sqrt();
        Self::scale(s, 0.5 / s, &self.d)
    }
    fn is_const(self) -> bool { self.d.iter().all(|x| *x == 0.0) }
}

macro_rules! ops {
    ($($tr:ident $f:ident |$a:ident,$b:ident| $dd:expr, |$x:ident,$y:ident| $df:expr;)*) => {$(
        impl<const N: usize> $tr for Dual<N> {
            type Output = Self;
            #[inline]
            fn $f(self, o: Self) -> Self { let ($a, $b) = (self, o); $dd }
        }
        impl<const N: usize> $tr<f64> for Dual<N> {
            type Output = Self;
            #[inline]
            fn $f(self, o: f64) -> Self { let ($x, $y) = (self, o); $df }
        }
    )*};
}
ops! {
    Add add |a, b| Self::mix(a.v + b.v, 1.0, &a.d, 1.0, &b.d), |x, y| Dual { v: x.v + y, d: x.d };
    Sub sub |a, b| Self::mix(a.v - b.v, 1.0, &a.d, -1.0, &b.d), |x, y| Dual { v: x.v - y, d: x.d };
    Mul mul |a, b| Self::mix(a.v * b.v, b.v, &a.d, a.v, &b.d), |x, y| Self::scale(x.v * y, y, &x.d);
}
impl<const N: usize> Div for Dual<N> {
    type Output = Self;
    #[inline]
    fn div(self, o: Self) -> Self {
        let i = 1.0 / o.v;
        let q = self.v * i;
        Self::mix(q, i, &self.d, -q * i, &o.d)
    }
}
impl<const N: usize> Neg for Dual<N> {
    type Output = Self;
    #[inline]
    fn neg(self) -> Self { Self::scale(-self.v, -1.0, &self.d) }
}
impl<const N: usize> AddAssign for Dual<N> {
    #[inline]
    fn add_assign(&mut self, o: Self) { *self = *self + o; }
}
