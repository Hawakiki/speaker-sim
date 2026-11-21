/** 불변 복소수. 솔버 내부는 성능을 위해 Float64Array 를 직접 쓰고, API 경계에서만 이 타입을 쓴다. */
export class Complex {
  readonly re: number
  readonly im: number

  constructor(re: number, im = 0) {
    this.re = re
    this.im = im
  }

  static polar(mag: number, phase: number): Complex {
    return new Complex(mag * Math.cos(phase), mag * Math.sin(phase))
  }

  add(o: Complex | number): Complex {
    const b = toComplex(o)
    return new Complex(this.re + b.re, this.im + b.im)
  }

  sub(o: Complex | number): Complex {
    const b = toComplex(o)
    return new Complex(this.re - b.re, this.im - b.im)
  }

  mul(o: Complex | number): Complex {
    const b = toComplex(o)
    return new Complex(this.re * b.re - this.im * b.im, this.re * b.im + this.im * b.re)
  }

  div(o: Complex | number): Complex {
    const b = toComplex(o)
    const d = b.re * b.re + b.im * b.im
    return new Complex((this.re * b.re + this.im * b.im) / d, (this.im * b.re - this.re * b.im) / d)
  }

  inv(): Complex {
    const d = this.re * this.re + this.im * this.im
    return new Complex(this.re / d, -this.im / d)
  }

  neg(): Complex {
    return new Complex(-this.re, -this.im)
  }

  conj(): Complex {
    return new Complex(this.re, -this.im)
  }

  scale(k: number): Complex {
    return new Complex(this.re * k, this.im * k)
  }

  abs(): number {
    return Math.hypot(this.re, this.im)
  }

  arg(): number {
    return Math.atan2(this.im, this.re)
  }
}

export const ZERO = new Complex(0, 0)

export function toComplex(x: Complex | number): Complex {
  return typeof x === 'number' ? new Complex(x, 0) : x
}

/** 순허수 j·x */
export function jx(x: number): Complex {
  return new Complex(0, x)
}

/** 병렬 합성 a‖b */
export function parallel(a: Complex, b: Complex): Complex {
  return a.mul(b).div(a.add(b))
}
