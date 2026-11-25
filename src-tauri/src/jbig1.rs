//! Pure-Rust ITU-T T.82 / T.85 (JBIG1) single-layer encoder compatible with
//! HP LaserJet M1005 MFP (`foo2xqx` XQX / ZjStream) hardware decoding.
//!
//! Parameters match `foo2xqx`:
//! - Single resolution layer (`dl = 0, dh = 0, planes = 1`)
//! - Stripe height `L0 = 128`
//! - `MX = 0, MY = 0` (no adaptive template movement)
//! - Order: `JBG_ILEAVE | JBG_SMID` (`0x03`)
//! - Options: `JBG_LRLTWO | JBG_TPBON` (+ T.85 BIH option bits `0x5c`)

const MARKER_STUFF: u8 = 0x00;
const MARKER_SDNORM: u8 = 0x02;
const MARKER_ESC: u8 = 0xff;
const TPB2CX: usize = 0x195;

/// ITU-T T.82 Table 24 LSZ probability estimation values.
const LSZTAB: [u16; 113] = [
    0x5a1d, 0x2586, 0x1114, 0x080b, 0x03d8, 0x01da, 0x00e5, 0x006f,
    0x0036, 0x001a, 0x000d, 0x0006, 0x0003, 0x0001, 0x5a7f, 0x3f25,
    0x2cf2, 0x207c, 0x17b9, 0x1182, 0x0cef, 0x09a1, 0x072f, 0x055c,
    0x0406, 0x0303, 0x0240, 0x01b1, 0x0144, 0x00f5, 0x00b7, 0x008a,
    0x0068, 0x004e, 0x003b, 0x002c, 0x5ae1, 0x484c, 0x3a0d, 0x2ef1,
    0x261f, 0x1f33, 0x19a8, 0x1518, 0x1177, 0x0e74, 0x0bfb, 0x09f8,
    0x0861, 0x0706, 0x05cd, 0x04de, 0x040f, 0x0363, 0x02d4, 0x025c,
    0x01f8, 0x01a4, 0x0160, 0x0125, 0x00f6, 0x00cb, 0x00ab, 0x008f,
    0x5b12, 0x4d04, 0x412c, 0x37d8, 0x2fe8, 0x293c, 0x2379, 0x1edf,
    0x1aa9, 0x174e, 0x1424, 0x119c, 0x0f6b, 0x0d51, 0x0bb6, 0x0a40,
    0x5832, 0x4d1c, 0x438e, 0x3bdd, 0x34ee, 0x2eae, 0x299a, 0x2516,
    0x5570, 0x4ca9, 0x44d9, 0x3e22, 0x3824, 0x32b4, 0x2e17, 0x56a8,
    0x4f46, 0x47e5, 0x41cf, 0x3c3d, 0x375e, 0x5231, 0x4c0f, 0x4639,
    0x415e, 0x5627, 0x50e7, 0x4b85, 0x5597, 0x504f, 0x5a10, 0x5522,
    0x59eb,
];

/// ITU-T T.82 Table 24 next-MPS state table.
const NMPSTAB: [u8; 113] = [
     1,  2,  3,  4,  5,  6,  7,  8,
     9, 10, 11, 12, 13, 13, 15, 16,
    17, 18, 19, 20, 21, 22, 23, 24,
    25, 26, 27, 28, 29, 30, 31, 32,
    33, 34, 35,  9, 37, 38, 39, 40,
    41, 42, 43, 44, 45, 46, 47, 48,
    49, 50, 51, 52, 53, 54, 55, 56,
    57, 58, 59, 60, 61, 62, 63, 32,
    65, 66, 67, 68, 69, 70, 71, 72,
    73, 74, 75, 76, 77, 78, 79, 48,
    81, 82, 83, 84, 85, 86, 87, 71,
    89, 90, 91, 92, 93, 94, 86, 96,
    97, 98, 99,100, 93,102,103,104,
    99,106,107,103,109,107,111,109,
    111,
];

/// ITU-T T.82 Table 24 next-LPS state table (bit 7 = SWTCH).
const NLPSTAB: [u8; 113] = [
    129,  14,  16,  18,  20,  23,  25,  28,
     30,  33,  35,   9,  10,  12, 143,  36,
     38,  39,  40,  42,  43,  45,  46,  48,
     49,  51,  52,  54,  56,  57,  59,  60,
     62,  63,  32,  33, 165,  64,  65,  67,
     68,  69,  70,  72,  73,  74,  75,  77,
     78,  79,  48,  50,  50,  51,  52,  53,
     54,  55,  56,  57,  58,  59,  61,  61,
    193,  80,  81,  82,  83,  84,  86,  87,
     87,  72,  72,  74,  74,  75,  77,  77,
    208,  88,  89,  90,  91,  92,  93,  86,
    216,  95,  96,  97,  99,  99,  93, 223,
    101, 102, 103, 104,  99, 105, 106, 107,
    103, 233, 108, 109, 110, 111, 238, 112,
    240,
];

struct ArithEncoder {
    st: [u8; 4096],
    c: u32,
    a: u32,
    sc: u32,
    ct: i32,
    buffer: i32,
}

impl ArithEncoder {
    fn new() -> Self {
        Self {
            st: [0u8; 4096],
            c: 0,
            a: 0x10000,
            sc: 0,
            ct: 11,
            buffer: -1,
        }
    }

    fn reset_interval(&mut self, reuse_st: bool) {
        if !reuse_st {
            self.st.fill(0);
        }
        self.c = 0;
        self.a = 0x10000;
        self.sc = 0;
        self.ct = 11;
        self.buffer = -1;
    }

    #[inline]
    fn encode(&mut self, cx: usize, pix: u32, out: &mut Vec<u8>) {
        let st_val = self.st[cx];
        let ss = (st_val & 0x7f) as usize;
        let lsz = LSZTAB[ss] as u32;

        if (((pix << 7) as u8 ^ st_val) & 0x80) != 0 {
            self.a = self.a.wrapping_sub(lsz);
            if self.a >= lsz {
                self.c = self.c.wrapping_add(self.a);
                self.a = lsz;
            }
            self.st[cx] = (st_val & 0x80) ^ NLPSTAB[ss];
        } else {
            self.a = self.a.wrapping_sub(lsz);
            if (self.a & 0xffff_8000) != 0 {
                return;
            }
            if self.a < lsz {
                self.c = self.c.wrapping_add(self.a);
                self.a = lsz;
            }
            self.st[cx] = (st_val & 0x80) | NMPSTAB[ss];
        }

        while self.a < 0x8000 {
            self.a <<= 1;
            self.c <<= 1;
            self.ct -= 1;
            if self.ct == 0 {
                let temp = self.c >> 19;
                if (temp & 0xffff_ff00) != 0 {
                    if self.buffer >= 0 {
                        let b = (self.buffer + 1) as u8;
                        out.push(b);
                        if b == MARKER_ESC {
                            out.push(MARKER_STUFF);
                        }
                    }
                    for _ in 0..self.sc {
                        out.push(0x00);
                    }
                    self.sc = 0;
                    self.buffer = (temp & 0xff) as i32;
                } else if temp == 0xff {
                    self.sc += 1;
                } else {
                    if self.buffer >= 0 {
                        out.push(self.buffer as u8);
                    }
                    for _ in 0..self.sc {
                        out.push(0xff);
                        out.push(MARKER_STUFF);
                    }
                    self.sc = 0;
                    self.buffer = temp as i32;
                }
                self.c &= 0x7_ffff;
                self.ct = 8;
            }
        }
    }

    fn flush(&mut self, out: &mut Vec<u8>) {
        let temp = self.a.wrapping_sub(1).wrapping_add(self.c) & 0xffff_0000;
        if temp < self.c {
            self.c = temp.wrapping_add(0x8000);
        } else {
            self.c = temp;
        }

        self.c <<= self.ct;
        if (self.c & 0xf800_0000) != 0 {
            if self.buffer >= 0 {
                let b = (self.buffer + 1) as u8;
                out.push(b);
                if b == MARKER_ESC {
                    out.push(MARKER_STUFF);
                }
            }
            if (self.c & 0x07ff_f800) != 0 {
                for _ in 0..self.sc {
                    out.push(0x00);
                }
            }
        } else {
            if self.buffer >= 0 {
                out.push(self.buffer as u8);
            }
            for _ in 0..self.sc {
                out.push(0xff);
                out.push(MARKER_STUFF);
            }
        }
        self.sc = 0;

        if (self.c & 0x07ff_f800) != 0 {
            let b1 = ((self.c >> 19) & 0xff) as u8;
            out.push(b1);
            if b1 == MARKER_ESC {
                out.push(MARKER_STUFF);
            }
            if (self.c & 0x0007_f800) != 0 {
                let b2 = ((self.c >> 11) & 0xff) as u8;
                out.push(b2);
                if b2 == MARKER_ESC {
                    out.push(MARKER_STUFF);
                }
            }
        }
    }
}

pub struct Jbig1EncodedPage {
    pub bih: [u8; 20],
    pub bid_chunks: Vec<Vec<u8>>,
}

/// Encodes a packed MSB-first 1-bpp monochrome bitmap (`1` = black, `0` = white)
/// into a 20-byte BIH and <=65536-byte BID chunks matching `foo2xqx`.
pub fn encode_jbig1_bie(bitmap: &[u8], width: u32, height: u32) -> Result<Jbig1EncodedPage, String> {
    if width == 0 || height == 0 || (width & 7) != 0 {
        return Err(format!(
            "Invalid JBIG1 bitmap dimensions {}x{} (width must be positive and byte-aligned).",
            width, height
        ));
    }

    let hbpl = (width / 8) as usize;
    let expected_len = hbpl * height as usize;
    if bitmap.len() != expected_len {
        return Err(format!(
            "JBIG1 bitmap size mismatch: got {} bytes, expected {} bytes.",
            bitmap.len(),
            expected_len
        ));
    }

    let l0: u32 = 128;
    let order: u8 = 0x03; // JBG_ILEAVE | JBG_SMID
    let options: u8 = 0x5c; // (JBG_DELAY_AT | JBG_LRLTWO | JBG_TPDON | JBG_TPBON | JBG_DPON) & 0x7f

    let mut bih = [0u8; 20];
    bih[0] = 0; // DL
    bih[1] = 0; // DH
    bih[2] = 1; // P (planes)
    bih[3] = 0; // reserved
    bih[4..8].copy_from_slice(&width.to_be_bytes());
    bih[8..12].copy_from_slice(&height.to_be_bytes());
    bih[12..16].copy_from_slice(&l0.to_be_bytes());
    bih[16] = 0; // MX
    bih[17] = 0; // MY
    bih[18] = order;
    bih[19] = options;

    let stripes = height.div_ceil(l0) as usize;
    let mut all_bid = Vec::with_capacity((expected_len / 12).max(1024));
    let mut encoder = ArithEncoder::new();
    let mut stripe_buf = Vec::with_capacity(16384);

    for stripe in 0..stripes {
        let reset = stripe == 0;
        encoder.reset_interval(!reset);
        stripe_buf.clear();

        let y_start = stripe * l0 as usize;
        let y_end = (y_start + l0 as usize).min(height as usize);

        let mut ltp_old: bool = if reset {
            false
        } else {
            let prev = &bitmap[(y_start - 1) * hbpl..y_start * hbpl];
            if y_start > 1 {
                let prev2 = &bitmap[(y_start - 2) * hbpl..(y_start - 1) * hbpl];
                prev == prev2
            } else {
                prev.iter().all(|&b| b == 0)
            }
        };

        for (i, y) in (y_start..y_end).enumerate() {
            let row = &bitmap[y * hbpl..(y + 1) * hbpl];
            let has_prev = i > 0 || !reset;
            let prev_row = if has_prev {
                Some(&bitmap[(y - 1) * hbpl..y * hbpl])
            } else {
                None
            };

            let ltp = match prev_row {
                Some(prev) => row == prev,
                None => row.iter().all(|&b| b == 0),
            };

            encoder.encode(TPB2CX, u32::from(ltp == ltp_old), &mut stripe_buf);
            ltp_old = ltp;
            if ltp {
                continue;
            }

            let mut line_h1: u32 = 0;
            let mut line_h2: u32 = match prev_row {
                Some(prev) => (prev[0] as u32) << 8,
                None => 0,
            };

            let mut j = 0u32;
            for byte_idx in 0..hbpl {
                line_h1 |= row[byte_idx] as u32;
                if let Some(prev) = prev_row {
                    if byte_idx + 1 < hbpl {
                        line_h2 |= prev[byte_idx + 1] as u32;
                    }
                }

                for _ in 0..8 {
                    line_h1 <<= 1;
                    line_h2 <<= 1;
                    let cx = (((line_h2 >> 10) & 0x3f0) | ((line_h1 >> 9) & 0x00f)) as usize;
                    let pix = (line_h1 >> 8) & 1;
                    encoder.encode(cx, pix, &mut stripe_buf);
                    j += 1;
                    if j >= width {
                        break;
                    }
                }
            }
        }

        encoder.flush(&mut stripe_buf);

        while stripe_buf.last() == Some(&0x00) {
            stripe_buf.pop();
        }
        if stripe_buf.last() == Some(&MARKER_ESC) {
            stripe_buf.push(MARKER_STUFF);
        }

        stripe_buf.push(MARKER_ESC);
        stripe_buf.push(MARKER_SDNORM);

        all_bid.extend_from_slice(&stripe_buf);
    }

    if all_bid.is_empty() {
        return Err("JBIG1 encoder produced an empty BID stream.".to_string());
    }

    let bid_chunks: Vec<Vec<u8>> = all_bid.chunks(65536).map(|c| c.to_vec()).collect();
    Ok(Jbig1EncodedPage { bih, bid_chunks })
}
