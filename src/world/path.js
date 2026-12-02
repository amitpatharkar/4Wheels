// Polyline path with arc-length parameterisation and fast nearest-point queries.
export class Path
{
    constructor(points, { closed = false, width = 10 } = {})
    {
        this.closed = closed
        this.width = width
        this.points = points.map((p) => ({ x: p.x, z: p.z }))
        const n = this.points.length
        this.segCount = closed ? n : n - 1
        this.cum = [0]
        for(let i = 0; i < this.segCount; i++)
        {
            const a = this.points[i], b = this.points[(i + 1) % n]
            this.cum.push(this.cum[i] + Math.hypot(b.x - a.x, b.z - a.z))
        }
        this.length = this.cum[this.segCount]

        // Uniform grid acceleration structure
        let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity
        for(const p of this.points)
        {
            minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x)
            minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z)
        }
        const pad = width + 30
        this.bounds = { minX: minX - pad, minZ: minZ - pad, maxX: maxX + pad, maxZ: maxZ + pad }
        this.cell = 16
        this.gw = Math.ceil((this.bounds.maxX - this.bounds.minX) / this.cell) + 1
        this.gh = Math.ceil((this.bounds.maxZ - this.bounds.minZ) / this.cell) + 1
        this.grid = new Map()
        for(let i = 0; i < this.segCount; i++)
        {
            const a = this.points[i], b = this.points[(i + 1) % n]
            const x0 = Math.floor((Math.min(a.x, b.x) - pad - this.bounds.minX) / this.cell)
            const x1 = Math.floor((Math.max(a.x, b.x) + pad - this.bounds.minX) / this.cell)
            const z0 = Math.floor((Math.min(a.z, b.z) - pad - this.bounds.minZ) / this.cell)
            const z1 = Math.floor((Math.max(a.z, b.z) + pad - this.bounds.minZ) / this.cell)
            for(let gx = x0; gx <= x1; gx++)
                for(let gz = z0; gz <= z1; gz++)
                {
                    const k = gz * this.gw + gx
                    if(!this.grid.has(k)) this.grid.set(k, [])
                    this.grid.get(k).push(i)
                }
        }
    }

    _segNearest(i, x, z, out)
    {
        const n = this.points.length
        const a = this.points[i], b = this.points[(i + 1) % n]
        const dx = b.x - a.x, dz = b.z - a.z
        const l2 = dx * dx + dz * dz
        let t = l2 > 0 ? ((x - a.x) * dx + (z - a.z) * dz) / l2 : 0
        t = Math.max(0, Math.min(1, t))
        const px = a.x + dx * t, pz = a.z + dz * t
        const d = Math.hypot(x - px, z - pz)
        if(d < out.dist)
        {
            const l = Math.sqrt(l2) || 1
            out.dist = d
            out.index = i
            out.t = t
            out.s = this.cum[i] + l * t
            out.x = px
            out.z = pz
            out.tx = dx / l
            out.tz = dz / l
            // signed lateral offset: + means to the right of the travel direction
            // (right = forward × up = (-tz, tx) in the XZ plane)
            out.side = (x - px) * (- out.tz) + (z - pz) * out.tx
        }
    }

    // Returns { dist, s, index, x, z, tx, tz, side } or null if far away
    nearest(x, z, maxDist = Infinity)
    {
        const out = { dist: Infinity }
        const b = this.bounds
        if(x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ)
        {
            const gx = Math.floor((x - b.minX) / this.cell)
            const gz = Math.floor((z - b.minZ) / this.cell)
            const list = this.grid.get(gz * this.gw + gx)
            if(list) for(const i of list) this._segNearest(i, x, z, out)
        }
        if(out.dist === Infinity)
        {
            if(maxDist < Infinity) return null
            for(let i = 0; i < this.segCount; i++) this._segNearest(i, x, z, out)
        }
        return out.dist <= maxDist ? out : null
    }

    pointAt(s)
    {
        if(this.closed) s = ((s % this.length) + this.length) % this.length
        else s = Math.max(0, Math.min(this.length, s))
        let lo = 0, hi = this.segCount
        while(lo < hi - 1)
        {
            const mid = (lo + hi) >> 1
            if(this.cum[mid] <= s) lo = mid
            else hi = mid
        }
        const n = this.points.length
        const a = this.points[lo], b = this.points[(lo + 1) % n]
        const l = this.cum[lo + 1] - this.cum[lo] || 1
        const t = (s - this.cum[lo]) / l
        return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, tx: (b.x - a.x) / l, tz: (b.z - a.z) / l }
    }
}
