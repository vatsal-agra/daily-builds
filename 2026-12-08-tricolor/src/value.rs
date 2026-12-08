//! Tagged values and object-header bit layout.
//!
//! A `Value` is one 64-bit word: `0` = null, low bit 1 = 63-bit integer, otherwise a reference
//! whose payload is `word_index << 1` (so word 0 is never a valid object and null is unambiguous).

#[derive(Copy, Clone, PartialEq, Eq, Debug, Hash)]
pub struct Value(pub u64);

pub const NULL: Value = Value(0);

impl Value {
    #[inline]
    pub fn int(i: i64) -> Value {
        Value(((i as u64) << 1) | 1)
    }
    #[inline]
    pub fn r#ref(idx: usize) -> Value {
        debug_assert!(idx >= 1);
        Value((idx as u64) << 1)
    }
    #[inline]
    pub fn is_null(self) -> bool {
        self.0 == 0
    }
    #[inline]
    pub fn is_int(self) -> bool {
        self.0 & 1 == 1
    }
    #[inline]
    pub fn is_ref(self) -> bool {
        self.0 != 0 && self.0 & 1 == 0
    }
    #[inline]
    pub fn as_int(self) -> i64 {
        (self.0 as i64) >> 1
    }
    /// Word index of the referenced object header. Only valid for refs.
    #[inline]
    pub fn idx(self) -> usize {
        (self.0 >> 1) as usize
    }
}

// ---- header layout -------------------------------------------------------------------------
// bits  0..27  number of fields (or payload words for FREE blocks)
// bits 28..29  colour (0 white, 1 gray, 2 black)
// bit  30      FREE block
// bit  31      FWD: forwarded; bits 32..63 then hold the new word index
// bits 32..39  age (unused by default)
// bit  40      REMEMBERED (generational remembered-set membership)
// bit  41      PAD: block has one trailing padding word
pub const NF_MASK: u64 = (1 << 28) - 1;
pub const COLOR_SHIFT: u64 = 28;
pub const COLOR_MASK: u64 = 3 << COLOR_SHIFT;
pub const FREE: u64 = 1 << 30;
pub const FWD: u64 = 1 << 31;
pub const REMEMBERED: u64 = 1 << 40;
pub const PAD: u64 = 1 << 41;

pub const WHITE: u64 = 0;
pub const GRAY: u64 = 1;
pub const BLACK: u64 = 2;

#[inline]
pub fn mk_header(nf: usize) -> u64 {
    nf as u64
}
#[inline]
pub fn h_nf(h: u64) -> usize {
    (h & NF_MASK) as usize
}
#[inline]
pub fn h_color(h: u64) -> u64 {
    (h & COLOR_MASK) >> COLOR_SHIFT
}
#[inline]
pub fn h_set_color(h: u64, c: u64) -> u64 {
    (h & !COLOR_MASK) | (c << COLOR_SHIFT)
}
#[inline]
pub fn h_is_free(h: u64) -> bool {
    h & FREE != 0
}
#[inline]
pub fn h_is_fwd(h: u64) -> bool {
    h & FWD != 0
}
#[inline]
pub fn h_fwd_target(h: u64) -> usize {
    (h >> 32) as usize
}
#[inline]
pub fn mk_fwd(new_idx: usize) -> u64 {
    FWD | ((new_idx as u64) << 32)
}
/// Total words (header included) a live object block occupies.
#[inline]
pub fn obj_words(nf: usize) -> usize {
    1 + nf.max(1)
}
/// Total words of the block starting at a header (object, padded object or free block).
#[inline]
pub fn block_words(h: u64) -> usize {
    if h_is_free(h) {
        1 + h_nf(h)
    } else {
        obj_words(h_nf(h)) + usize::from(h & PAD != 0)
    }
}
