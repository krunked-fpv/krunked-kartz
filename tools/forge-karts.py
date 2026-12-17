#!/usr/bin/env python3
"""
Krunked Kartz — Local RTX 5070 Ti Image-to-3D GLB Kart Forge.

Converts studio concept images (josh .. ozias) into game-ready, textured,
forward-aligned (+Z) .glb hero kart models inside public/models/karts/ using
Hunyuan3D-2 (ShapeGen DiT v2.0 + Paint v2.0 Turbo) with all Python venvs,
model caches, and intermediate artifacts kept strictly outside the repo at
C:\\krunked-3d-forge\\.

Usage:
  C:\\krunked-3d-forge\\.venv\\Scripts\\python.exe tools/forge-karts.py --slugs josh
  C:\\krunked-3d-forge\\.venv\\Scripts\\python.exe tools/forge-karts.py --slugs all
  C:\\krunked-3d-forge\\.venv\\Scripts\\python.exe tools/forge-karts.py --slugs josh --reorient-only --yaw-override josh=-12
"""

from __future__ import annotations

import argparse
import gc
import io
import json
import math
import os
import sys
import time
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

# Keep all HuggingFace, Hunyuan3D, and rembg caches strictly outside the repo.
FORGE_ROOT = Path(os.environ.get("KRUNKED_FORGE_ROOT", r"C:\krunked-3d-forge"))
os.environ.setdefault("HF_HOME", str(FORGE_ROOT / "hf-cache"))
os.environ.setdefault("HY3DGEN_MODELS", str(FORGE_ROOT / "models"))
os.environ.setdefault("U2NET_HOME", str(FORGE_ROOT / "u2net"))

HY3D_REPO = FORGE_ROOT / "Hunyuan3D-2"
if HY3D_REPO.exists() and str(HY3D_REPO) not in sys.path:
    sys.path.insert(0, str(HY3D_REPO))

import cv2
import numpy as np
from PIL import Image
import pymeshlab
import trimesh

ROSTER_SLUGS: Tuple[str, ...] = (
    "josh",
    "krunked",
    "scott",
    "jared",
    "d-love",
    "panyard",
    "c-wade",
    "mowissa",
    "violet",
    "ozias",
)

SUPPORTED_EXTS: Tuple[str, ...] = (".png", ".jpg", ".jpeg", ".webp")

# Fine per-slug extra yaw tweaks (degrees around +Y) applied after PCA +Z alignment.
# Updated once models are visually verified from the turntable and rear chase cam.
DEFAULT_YAW_OVERRIDES: Dict[str, float] = {}


def find_concept_image(input_dir: Path, slug: str) -> Path:
    for ext in SUPPORTED_EXTS:
        cand = input_dir / f"{slug}{ext}"
        if cand.exists():
            return cand
    raise FileNotFoundError(
        f"No concept image found for '{slug}' in {input_dir} (checked {SUPPORTED_EXTS})"
    )


def strip_white_studio_bg(src_path: Path, out_size: int = 1024, margin_ratio: float = 0.08) -> Image.Image:
    """
    Cleanly strips pure white studio backgrounds while preserving opaque white
    details inside the kart (white racing stripes, gloves, shirts).

    Strategy:
      1. Run rembg (u2net) to isolate the kart + driver and open interior white
         gaps (roll cages, steering wheel holes, under-chassis gaps).
      2. Compute a border-seeded flood-fill of near-white exterior pixels
         (R,G,B >= 245) to ensure zero white floor halo survives under tires.
      3. Combine masks: keep foreground pixels from rembg AND clear border-connected
         pure-white pixels; erode 1px on any bright halo fringe so zero white
         floor plane bakes onto the tires.
      4. Crop tightly to the foreground bbox and center on a square RGBA canvas.
    """
    from rembg import new_session, remove

    img = Image.open(src_path).convert("RGBA")
    rgb = np.array(img)[:, :, :3]
    h, w = rgb.shape[:2]

    # 1. rembg foreground matte
    session = new_session("u2net")
    rembg_out = remove(img, session=session)
    alpha = np.array(rembg_out)[:, :, 3].astype(np.uint8)

    # 2. Border-connected near-white exterior flood fill
    near_white = (
        (rgb[:, :, 0] >= 244) & (rgb[:, :, 1] >= 244) & (rgb[:, :, 2] >= 244)
    ).astype(np.uint8)
    ff_mask = np.zeros((h + 2, w + 2), dtype=np.uint8)
    work = near_white.copy()
    # Seed all four corners + border white pixels
    for x in range(0, w, max(1, w // 32)):
        if work[0, x] == 1:
            cv2.floodFill(work, ff_mask, (x, 0), 2)
        if work[h - 1, x] == 1:
            cv2.floodFill(work, ff_mask, (x, h - 1), 2)
    for y in range(0, h, max(1, h // 32)):
        if work[y, 0] == 1:
            cv2.floodFill(work, ff_mask, (0, y), 2)
        if work[y, w - 1] == 1:
            cv2.floodFill(work, ff_mask, (w - 1, y), 2)
    exterior_white = work == 2

    # 3. Clean alpha: zero out border-connected white + faint low-alpha wisps
    clean_alpha = alpha.copy()
    clean_alpha[exterior_white] = 0
    clean_alpha[clean_alpha < 32] = 0

    # Keep largest connected component (drops tiny stray background speckles)
    binary = (clean_alpha > 127).astype(np.uint8)
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(binary, connectivity=8)
    if num_labels > 1:
        largest = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
        keep = labels == largest
        # Allow secondary nearby components > 0.5% of main area (e.g. disconnected accent)
        min_area = max(64, int(stats[largest, cv2.CC_STAT_AREA] * 0.005))
        for lbl in range(1, num_labels):
            if stats[lbl, cv2.CC_STAT_AREA] >= min_area:
                keep |= labels == lbl
        clean_alpha[~keep] = 0

    # Defringe 1px bright white halo along outer boundary only
    fg_mask = (clean_alpha > 0).astype(np.uint8)
    eroded = cv2.erode(fg_mask, np.ones((3, 3), np.uint8), iterations=1)
    border_ring = (fg_mask > 0) & (eroded == 0)
    bright_ring = border_ring & (rgb.min(axis=2) >= 225)
    clean_alpha[bright_ring] = 0

    # Zero RGB on fully transparent pixels so no white bleeds during resizing
    out_rgba = np.dstack([rgb, clean_alpha])
    out_rgba[clean_alpha == 0, :3] = 0

    ys, xs = np.where(clean_alpha > 0)
    if len(xs) == 0:
        raise RuntimeError(f"Background removal produced empty image for {src_path}")
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    crop = Image.fromarray(out_rgba[y0:y1, x0:x1], mode="RGBA")

    cw, ch = crop.size
    side = int(math.ceil(max(cw, ch) * (1.0 + 2.0 * margin_ratio)))
    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    canvas.paste(crop, ((side - cw) // 2, (side - ch) // 2), crop)
    if side != out_size:
        canvas = canvas.resize((out_size, out_size), Image.LANCZOS)
    return canvas


def clean_and_decimate_mesh(
    mesh: trimesh.Trimesh,
    target_faces: int = 28000,
    head_preserve_y_frac: float = 0.62,
    head_weight: float = 100.0,
) -> trimesh.Trimesh:
    """
    In-memory PyMeshLab floater removal + head-preserving quadric edge collapse
    decimation (Windows-safe).

    Protects upper-Y driver head/face geometry at high density via per-vertex
    quadric quality weighting while decimating lower chassis/tires to hit
    target_faces cleanly with a watertight, seamless transition at the neck.
    """
    verts = np.asarray(mesh.vertices, dtype=np.float64)
    faces = np.asarray(mesh.faces, dtype=np.int32)

    ms = pymeshlab.MeshSet()
    ms.add_mesh(pymeshlab.Mesh(vertex_matrix=verts, face_matrix=faces), "raw")

    # Remove tiny disconnected floater specks
    ms.apply_filter(
        "compute_selection_by_small_disconnected_components_per_face",
        nbfaceratio=0.008,
    )
    ms.apply_filter("compute_selection_transfer_face_to_vertex", inclusive=False)
    ms.apply_filter("meshing_remove_selected_vertices_and_faces")

    # Remove duplicate/degenerate geometry before decimation
    ms.apply_filter("meshing_remove_duplicate_faces")
    ms.apply_filter("meshing_remove_duplicate_vertices")
    ms.apply_filter("meshing_remove_null_faces")

    cur_faces = ms.current_mesh().face_number()
    if cur_faces > target_faces:
        if head_preserve_y_frac is not None and head_weight > 1.0:
            cv = ms.current_mesh().vertex_matrix()
            cf = ms.current_mesh().face_matrix()
            y_min = float(cv[:, 1].min())
            y_max = float(cv[:, 1].max())
            height = max(1e-6, y_max - y_min)
            y_norm = (cv[:, 1] - y_min) / height

            # Smooth ramp across a 5% neck band so there is zero density seam
            ramp_lo = max(0.0, head_preserve_y_frac - 0.05)
            ramp_hi = min(1.0, head_preserve_y_frac)
            t = np.clip((y_norm - ramp_lo) / max(1e-6, ramp_hi - ramp_lo), 0.0, 1.0)
            v_qual = 1.0 + (head_weight - 1.0) * (t * t)

            ms_w = pymeshlab.MeshSet()
            ms_w.add_mesh(
                pymeshlab.Mesh(vertex_matrix=cv, face_matrix=cf, v_scalar_array=v_qual),
                "weighted",
            )
            ms_w.apply_filter(
                "meshing_decimation_quadric_edge_collapse",
                targetfacenum=target_faces,
                qualitythr=0.5,
                preserveboundary=True,
                boundaryweight=2.0,
                preservenormal=True,
                preservetopology=True,
                qualityweight=True,
                autoclean=True,
            )
            ms = ms_w
        else:
            ms.apply_filter(
                "meshing_decimation_quadric_edge_collapse",
                targetfacenum=target_faces,
                qualitythr=0.5,
                preserveboundary=True,
                boundaryweight=2.0,
                preservenormal=True,
                preservetopology=True,
                autoclean=True,
            )

    out_v = ms.current_mesh().vertex_matrix()
    out_f = ms.current_mesh().face_matrix()
    return trimesh.Trimesh(vertices=out_v, faces=out_f, process=True)


def auto_orient_kart_plus_z(
    mesh: trimesh.Trimesh,
    extra_yaw_deg: float = 0.0,
) -> Tuple[trimesh.Trimesh, float]:
    """
    Orients a forged kart mesh so:
      - Forward nose points along +Z
      - Up is +Y, lowest vertex rests flush at Y = 0
      - Centered in X and Z (X_mid = 0, Z_mid = 0)

    Uses 2D XZ PCA on the lower chassis/wheels (bottom 45% height) to align the
    long axis to Z, then breaks the 180-deg ambiguity by checking that the tall
    upper half (driver's head + rear engine/wing) sits behind (-Z) the low front
    nosecone (+Z). Applies extra_yaw_deg afterward for fine manual dialing.
    """
    m = mesh.copy()
    v = np.asarray(m.vertices, dtype=np.float64)

    y_min, y_max = v[:, 1].min(), v[:, 1].max()
    height = max(1e-6, y_max - y_min)
    lower = v[v[:, 1] <= y_min + 0.45 * height]
    if len(lower) < 50:
        lower = v

    xz = lower[:, [0, 2]]
    xz_center = xz.mean(axis=0)
    xz_centered = xz - xz_center
    cov = np.cov(xz_centered.T)
    eigvals, eigvecs = np.linalg.eigh(cov)
    # Principal (longest) horizontal axis
    principal = eigvecs[:, int(np.argmax(eigvals))]  # [px, pz]

    # Angle to rotate principal axis onto +Z = [0, 1]
    # Rotation around +Y by theta maps (x, z) -> (x cos t + z sin t, -x sin t + z cos t)
    # Wait: in right-handed Three.js Y-up, R_y(t) maps:
    #   x' =  x cos t + z sin t
    #   z' = -x sin t + z cos t
    # So to map [px, pz] -> [0, 1], we need px cos t + pz sin t = 0 => tan t = -px / pz
    # i.e. t = atan2(-px, pz)
    theta = math.atan2(-principal[0], principal[1])

    def rot_y(pts: np.ndarray, ang: float) -> np.ndarray:
        c, s = math.cos(ang), math.sin(ang)
        out = pts.copy()
        out[:, 0] = pts[:, 0] * c + pts[:, 2] * s
        out[:, 2] = -pts[:, 0] * s + pts[:, 2] * c
        return out

    v_rot = rot_y(v, theta)

    # Disambiguate +Z (front nose) vs -Z (rear engine/seat/driver head):
    # Driver head + rear spoiler/engine sit in the upper 45% toward the REAR (-Z),
    # while the lower chassis nose extends further forward (+Z).
    upper_mask = v_rot[:, 1] >= y_min + 0.55 * height
    lower_mask = v_rot[:, 1] <= y_min + 0.35 * height
    if upper_mask.sum() > 20 and lower_mask.sum() > 20:
        z_upper = float(v_rot[upper_mask, 2].mean())
        z_lower = float(v_rot[lower_mask, 2].mean())
        if z_upper > z_lower:
            theta += math.pi

    total_yaw_rad = theta + math.radians(extra_yaw_deg)
    v_final = rot_y(v, total_yaw_rad)

    # Seat flush on Y = 0 and center horizontally on X = 0, Z = 0
    bmin = v_final.min(axis=0)
    bmax = v_final.max(axis=0)
    v_final[:, 0] -= 0.5 * (bmin[0] + bmax[0])
    v_final[:, 1] -= bmin[1]
    v_final[:, 2] -= 0.5 * (bmin[2] + bmax[2])

    m.vertices = v_final
    return m, math.degrees(total_yaw_rad)


def extract_albedo_image(mesh: trimesh.Trimesh) -> Image.Image:
    vis = getattr(mesh, "visual", None)
    mat = getattr(vis, "material", None) if vis is not None else None
    img = None
    if mat is not None:
        img = getattr(mat, "baseColorTexture", None) or getattr(mat, "image", None)
    if img is None and vis is not None:
        img = getattr(vis, "image", None)
    if img is None:
        raise RuntimeError("Textured mesh has no embedded albedo texture image")
    if isinstance(img, Image.Image):
        return img.convert("RGB")
    return Image.fromarray(np.asarray(img)).convert("RGB")


def export_game_glb(
    mesh: trimesh.Trimesh,
    out_path: Path,
    slug: str,
    tex_size: int = 2048,
    max_mb: float = 3.98,
) -> Dict[str, object]:
    """
    Exports a clean, self-contained binary .glb with crisp embedded PNG albedo
    (auto-stepping 2048 -> 1536 -> 1024px Lanczos to keep the highest PNG
    resolution strictly <= max_mb, with JPEG q=92 only as a last resort),
    PBRMaterial (metallicFactor=0, roughnessFactor=0.62), smooth normals,
    and zero external CDN / Draco / KTX2 dependencies.
    """
    albedo_src = extract_albedo_image(mesh)
    uv = np.asarray(mesh.visual.uv, dtype=np.float32)

    def _build_and_dump(tex_img: Image.Image) -> bytes:
        mat = trimesh.visual.material.PBRMaterial(
            name=f"{slug}_body",
            baseColorTexture=tex_img,
            metallicFactor=0.0,
            roughnessFactor=0.62,
            doubleSided=False,
        )
        export_mesh = trimesh.Trimesh(
            vertices=np.asarray(mesh.vertices, dtype=np.float32),
            faces=np.asarray(mesh.faces, dtype=np.int32),
            visual=trimesh.visual.TextureVisuals(uv=uv, material=mat),
            process=False,
        )
        # Ensure clean smooth vertex normals
        _ = export_mesh.vertex_normals
        scene = trimesh.Scene()
        scene.add_geometry(export_mesh, node_name=f"{slug}_kart", geom_name=f"{slug}_kart")
        return trimesh.exchange.gltf.export_glb(scene)

    max_bytes = int(max_mb * 1024 * 1024)
    src_w, src_h = albedo_src.size
    aspect = src_w / max(1, src_h)

    def _dims_for(max_dim: int) -> Tuple[int, int]:
        if abs(aspect - 1.0) < 0.02:
            return (max_dim, max_dim)
        if src_w >= src_h:
            return (max_dim, max(64, int(round(max_dim / aspect))))
        return (max(64, int(round(max_dim * aspect))), max_dim)

    # Candidate PNG sizes in descending order starting at requested tex_size
    cand_sizes: List[int] = [tex_size]
    for fallback_sz in (1536, 1024):
        if fallback_sz < tex_size and fallback_sz not in cand_sizes:
            cand_sizes.append(fallback_sz)

    chosen_size = cand_sizes[-1]
    chosen_albedo = albedo_src
    glb_bytes = b""
    for sz in cand_sizes:
        tw, th = _dims_for(sz)
        tex_img = albedo_src if albedo_src.size == (tw, th) else albedo_src.resize((tw, th), Image.LANCZOS)
        candidate = _build_and_dump(tex_img)
        chosen_size = sz
        chosen_albedo = tex_img
        glb_bytes = candidate
        if len(candidate) <= max_bytes:
            break

    # If even 1024px PNG exceeds max_bytes, re-encode texture as crisp JPEG q=92
    if len(glb_bytes) > max_bytes:
        import pygltflib

        # Prefer highest requested size (up to 1536) when JPEG-compressed since JPEG is compact
        jpeg_sz = min(max(tex_size, 1024), 1536)
        tw, th = _dims_for(jpeg_sz)
        chosen_albedo = (
            albedo_src if albedo_src.size == (tw, th) else albedo_src.resize((tw, th), Image.LANCZOS)
        )
        chosen_size = jpeg_sz
        glb_bytes = _build_and_dump(chosen_albedo)

        buf = io.BytesIO()
        chosen_albedo.save(buf, format="JPEG", quality=92, optimize=True)
        jpeg_bytes = buf.getvalue()

        # Patch the PNG image buffer inside the GLB with JPEG via pygltflib
        tmp_path = out_path.with_suffix(".tmp.glb")
        tmp_path.write_bytes(glb_bytes)
        gltf = pygltflib.GLTF2().load(str(tmp_path))
        blob = bytearray(gltf.binary_blob())
        if gltf.images:
            img_def = gltf.images[0]
            bv_idx = img_def.bufferView
            if bv_idx is not None:
                bv = gltf.bufferViews[bv_idx]
                new_offset = len(blob)
                while new_offset % 4 != 0:
                    blob.append(0)
                    new_offset += 1
                blob.extend(jpeg_bytes)
                while len(blob) % 4 != 0:
                    blob.append(0)
                bv.byteOffset = new_offset
                bv.byteLength = len(jpeg_bytes)
                img_def.mimeType = "image/jpeg"
                gltf.buffers[0].byteLength = len(blob)
                gltf.set_binary_blob(bytes(blob))
                gltf.save_binary(str(out_path))
                tmp_path.unlink(missing_ok=True)
                glb_bytes = out_path.read_bytes()
        else:
            tmp_path.unlink(missing_ok=True)
            out_path.write_bytes(glb_bytes)
    else:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_bytes(glb_bytes)

    bmin = mesh.bounds[0]
    bmax = mesh.bounds[1]
    ext = bmax - bmin
    return {
        "slug": slug,
        "file": str(out_path),
        "bytes": len(glb_bytes),
        "mb": round(len(glb_bytes) / (1024 * 1024), 3),
        "tex_size": chosen_size,
        "triangles": int(len(mesh.faces)),
        "vertices": int(len(mesh.vertices)),
        "extents_xyz": [round(float(x), 4) for x in ext],
        "min_xyz": [round(float(x), 4) for x in bmin],
        "max_xyz": [round(float(x), 4) for x in bmax],
    }


def render_orthoview_contact_sheet(mesh: trimesh.Trimesh, out_path: Path, size: int = 384) -> None:
    """
    Renders a fast 4-panel textured GPU contact sheet (Front +Z, Rear -Z,
    Right Side, Front-Left 3/4) using custom_rasterizer so we can visually
    inspect orientation and texture fidelity directly in Python.
    """
    import torch
    import custom_rasterizer as cr

    albedo = extract_albedo_image(mesh)
    tex = torch.from_numpy(np.asarray(albedo, dtype=np.float32) / 255.0).cuda()  # [H,W,3]
    th, tw = tex.shape[:2]

    verts = np.asarray(mesh.vertices, dtype=np.float32)
    faces = np.asarray(mesh.faces, dtype=np.int32)
    uv = np.asarray(mesh.visual.uv, dtype=np.float32)

    center = 0.5 * (verts.min(axis=0) + verts.max(axis=0))
    radius = float(np.linalg.norm(verts - center, axis=1).max())
    v_norm = (verts - center) / max(radius, 1e-5)

    tri_t = torch.from_numpy(faces).cuda().int()
    uv_t = torch.from_numpy(uv).cuda().float().unsqueeze(0)

    def render_view(azim_deg: float, elev_deg: float, label: str) -> np.ndarray:
        az = math.radians(azim_deg)
        el = math.radians(elev_deg)
        # Camera looks at origin from direction (sin(az)cos(el), sin(el), cos(az)cos(el))
        cam_pos = np.array(
            [math.sin(az) * math.cos(el), math.sin(el), math.cos(az) * math.cos(el)],
            dtype=np.float32,
        )
        forward = -cam_pos / np.linalg.norm(cam_pos)
        world_up = np.array([0.0, 1.0, 0.0], dtype=np.float32)
        right = np.cross(forward, world_up)
        right /= max(np.linalg.norm(right), 1e-6)
        up = np.cross(right, forward)

        # Orthographic projection into clip space [-1, 1] with preserved CCW winding
        scale = 1.15
        x_ndc = (v_norm @ right) / scale
        y_ndc = (v_norm @ up) / scale
        z_ndc = -(v_norm @ forward) * 0.4 + 0.5
        w_ndc = np.ones_like(x_ndc)
        pos_clip = np.stack([x_ndc, y_ndc, z_ndc, w_ndc], axis=-1).astype(np.float32)
        pos_t = torch.from_numpy(pos_clip).cuda().unsqueeze(0)

        fi, bary = cr.rasterize(pos_t, tri_t, [size, size])
        uv_pix = cr.interpolate(uv_t, fi, bary, tri_t)[0]  # [H, W, 2]
        hit = (fi[0] > 0)

        u = (uv_pix[..., 0].clamp(0, 1) * (tw - 1)).long()
        v_coord = ((1.0 - uv_pix[..., 1].clamp(0, 1)) * (th - 1)).long()
        img = torch.full((size, size, 3), 0.16, device="cuda", dtype=torch.float32)
        img[hit] = tex[v_coord[hit], u[hit]]

        # Flip vertically so +up is top of image
        arr = (img.clamp(0, 1).cpu().numpy()[::-1].copy() * 255).astype(np.uint8)
        cv2.putText(arr, label, (10, 26), cv2.FONT_HERSHEY_SIMPLEX, 0.65, (255, 255, 0), 2, cv2.LINE_AA)
        return arr

    # Remember: kart nose is +Z!
    # Camera at azim=0 sits at +Z looking toward origin -> FRONT view
    # Camera at azim=180 sits at -Z looking toward origin -> REAR chase view
    # Camera at azim=-90 sits at -X (right side) -> RIGHT side view
    # Camera at azim=35, elev=22 -> FRONT-LEFT 3/4 turntable view
    p_front = render_view(0, 14, "FRONT (+Z)")
    p_rear = render_view(180, 16, "REAR CHASE (-Z)")
    p_side = render_view(-90, 10, "RIGHT SIDE")
    p_qtr = render_view(35, 22, "3/4 TURNTABLE")

    grid = np.vstack([np.hstack([p_front, p_rear]), np.hstack([p_side, p_qtr])])
    out_path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(grid).save(out_path)


def free_cuda() -> None:
    import torch

    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()
        torch.cuda.ipc_collect()


def parse_yaw_overrides(items: Sequence[str]) -> Dict[str, float]:
    out = dict(DEFAULT_YAW_OVERRIDES)
    for raw in items:
        if "=" not in raw:
            raise ValueError(f"Expected slug=deg for --yaw-override, got '{raw}'")
        k, v = raw.split("=", 1)
        out[k.strip().lower()] = float(v.strip())
    return out


def decimate_textured_mesh(
    mesh: trimesh.Trimesh,
    target_faces: int,
    tmp_dir: Path,
) -> trimesh.Trimesh:
    """UV-preserving PyMeshLab quadric decimation for already-painted meshes."""
    if len(mesh.faces) <= target_faces:
        return mesh
    albedo = extract_albedo_image(mesh)
    tmp_in = tmp_dir / "_uv_dec_in.obj"
    tmp_out = tmp_dir / "_uv_dec_out.obj"
    mesh.export(str(tmp_in))
    ms = pymeshlab.MeshSet()
    ms.load_new_mesh(str(tmp_in))
    ms.apply_filter(
        "meshing_decimation_quadric_edge_collapse_with_texture",
        targetfacenum=target_faces,
        qualitythr=0.5,
        preserveboundary=True,
        preservenormal=True,
    )
    ms.save_current_mesh(str(tmp_out), save_wedge_texcoord=True)
    dec = load_textured_trimesh(tmp_out)
    mat = trimesh.visual.material.PBRMaterial(
        name="dec_mat",
        baseColorTexture=albedo,
        metallicFactor=0.0,
        roughnessFactor=0.62,
    )
    return trimesh.Trimesh(
        vertices=np.asarray(dec.vertices, dtype=np.float32),
        faces=np.asarray(dec.faces, dtype=np.int32),
        visual=trimesh.visual.TextureVisuals(uv=np.asarray(dec.visual.uv, dtype=np.float32), material=mat),
        process=False,
    )


def composite_sculpted_head(
    body_mesh: trimesh.Trimesh,
    head_mesh: trimesh.Trimesh,
    slug: str,
    tmp_dir: Path,
    target_total_faces: int = 28500,
    atlas_half_px: int = 1024,
    head_yaw_deg: float = 0.0,
    head_scale_override: Optional[float] = None,
    head_offset_xyz: Tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> trimesh.Trimesh:
    """
    Same-Drawing Head-Detail Sculpt Pass compositor:
      1. Excises ONLY the driver's low-detail head from the oriented full-vehicle
         mesh (preserving 100% of steering wheel, hands, seat, roll cage, exhaust,
         and kart chassis).
      2. Aligns, scales, and seats the independently forged + painted high-detail
         head (forged from the exact same original drawing) cleanly onto the neck.
      3. Decimates the body mesh with UV preservation so body + sculpted head fits
         cleanly inside target_total_faces (24k-30k tris).
      4. Packs body albedo (left half) and high-detail head albedo (right half)
         into a single unified 2:1 power-of-two PNG texture atlas.
    """
    body_tex = extract_albedo_image(body_mesh)
    head_tex = extract_albedo_image(head_mesh)

    bv = np.asarray(body_mesh.vertices, dtype=np.float64)
    bf = np.asarray(body_mesh.faces, dtype=np.int32)
    buv = np.asarray(body_mesh.visual.uv, dtype=np.float64)
    fc = bv[bf].mean(axis=1)  # face centroids

    # Sample approximate face RGB from body albedo for color-aware hair/collar excision
    bt_arr = np.asarray(body_tex)
    bth, btw = bt_arr.shape[:2]
    fuv = buv[bf].mean(axis=1)
    fu = np.clip((fuv[:, 0] * (btw - 1)).astype(int), 0, btw - 1)
    fv = np.clip(((1.0 - fuv[:, 1]) * (bth - 1)).astype(int), 0, bth - 1)
    frgb = bt_arr[fv, fu]

    if slug == "panyard":
        # Excise ONLY Panyard's melted head (steering wheel starts z >= 0.18, seat backrest z <= -0.26)
        cut_mask = (
            (fc[:, 1] >= 1.430)
            & (fc[:, 2] >= -0.200)
            & (fc[:, 2] <= 0.175)
            & (np.abs(fc[:, 0]) <= 0.175)
        )
        target_height = 0.345
        anchor_x = 0.0
        anchor_y_bottom = 1.422
        anchor_z_center = -0.022
    elif slug == "violet":
        # Excise Violet's flattened head, neck fringe & old blonde hair tips while keeping purple jumpsuit & rear exhaust intact
        is_purple_suit = (frgb[:, 2].astype(int) > frgb[:, 1].astype(int) + 22) & (frgb[:, 0] > 85)
        is_hair_or_skin = (
            ((frgb[:, 0] > 140) & (frgb[:, 1] > 105) & (frgb[:, 2] < 155))
            | ((frgb[:, 0] > 155) & (frgb[:, 1] > 110) & (frgb[:, 2] > 85) & (frgb[:, 2] < 175))
        ) & (~is_purple_suit)
        in_neck_col = (np.abs(fc[:, 0]) <= 0.18) & (fc[:, 2] >= -0.32) & (fc[:, 2] <= 0.12)
        cut_mask = (
            ((fc[:, 1] >= 1.005) & (fc[:, 2] >= -0.590))
            | ((fc[:, 1] >= 0.935) & in_neck_col & (~is_purple_suit))
            | ((fc[:, 1] >= 0.825) & (fc[:, 2] >= -0.590) & is_hair_or_skin)
        )
        target_height = 0.905
        anchor_x = 0.0
        anchor_y_bottom = 0.805
        anchor_z_center = -0.170
    else:
        raise ValueError(f"Head-sculpt excision box not configured for '{slug}'")

    keep_faces = bf[~cut_mask]
    # Compact body vertices to referenced ones only
    used_v, inv = np.unique(keep_faces.reshape(-1), return_inverse=True)
    body_clean_v = bv[used_v]
    body_clean_uv = buv[used_v]
    body_clean_f = inv.reshape(-1, 3).astype(np.int32)

    body_clean = trimesh.Trimesh(
        vertices=body_clean_v.astype(np.float32),
        faces=body_clean_f,
        visual=trimesh.visual.TextureVisuals(
            uv=body_clean_uv.astype(np.float32),
            material=trimesh.visual.material.PBRMaterial(name="body_tmp", baseColorTexture=body_tex),
        ),
        process=False,
    )

    # Decimate body if needed so body + sculpted head hits target_total_faces cleanly
    head_faces_n = len(head_mesh.faces)
    body_budget = max(12000, target_total_faces - head_faces_n)
    if len(body_clean.faces) > body_budget:
        body_clean = decimate_textured_mesh(body_clean, body_budget, tmp_dir)

    # Orient, scale, and position the sculpted head onto the neck anchor
    hv = np.asarray(head_mesh.vertices, dtype=np.float64).copy()
    hf = np.asarray(head_mesh.faces, dtype=np.int32)
    huv = np.asarray(head_mesh.visual.uv, dtype=np.float64).copy()

    if abs(head_yaw_deg) > 1e-4:
        rad = math.radians(head_yaw_deg)
        c, s = math.cos(rad), math.sin(rad)
        rx = hv[:, 0] * c + hv[:, 2] * s
        rz = -hv[:, 0] * s + hv[:, 2] * c
        hv[:, 0], hv[:, 2] = rx, rz

    hmin = hv.min(axis=0)
    hmax = hv.max(axis=0)
    h_ext = hmax - hmin
    scale = head_scale_override if head_scale_override is not None else (target_height / max(1e-6, h_ext[1]))

    # Center X/Z and place minY at anchor_y_bottom
    hv[:, 0] = (hv[:, 0] - 0.5 * (hmin[0] + hmax[0])) * scale + anchor_x + head_offset_xyz[0]
    hv[:, 1] = (hv[:, 1] - hmin[1]) * scale + anchor_y_bottom + head_offset_xyz[1]
    hv[:, 2] = (hv[:, 2] - 0.5 * (hmin[2] + hmax[2])) * scale + anchor_z_center + head_offset_xyz[2]

    # Combine meshes into ONE unified mesh + ONE 2:1 (2048x1024) PNG atlas
    b_v = np.asarray(body_clean.vertices, dtype=np.float32)
    b_f = np.asarray(body_clean.faces, dtype=np.int32)
    b_uv = np.asarray(body_clean.visual.uv, dtype=np.float32).copy()

    # Remap UVs with 2px gutter inset so linear sampling never bleeds across u=0.5
    b_uv[:, 0] = 0.001 + np.clip(b_uv[:, 0], 0.0, 1.0) * 0.498
    b_uv[:, 1] = np.clip(b_uv[:, 1], 0.0, 1.0)

    h_uv = huv.astype(np.float32)
    h_uv[:, 0] = 0.501 + np.clip(h_uv[:, 0], 0.0, 1.0) * 0.498
    h_uv[:, 1] = np.clip(h_uv[:, 1], 0.0, 1.0)

    atlas = Image.new("RGB", (atlas_half_px * 2, atlas_half_px))
    atlas.paste(body_tex.resize((atlas_half_px, atlas_half_px), Image.LANCZOS), (0, 0))
    atlas.paste(head_tex.resize((atlas_half_px, atlas_half_px), Image.LANCZOS), (atlas_half_px, 0))

    all_v = np.vstack([b_v, hv.astype(np.float32)])
    all_f = np.vstack([b_f, hf + len(b_v)])
    all_uv = np.vstack([b_uv, h_uv])

    # Re-seat flush on Y = 0 while preserving X/Z centering
    all_v[:, 1] -= float(all_v[:, 1].min())

    mat = trimesh.visual.material.PBRMaterial(
        name=f"{slug}_body",
        baseColorTexture=atlas,
        metallicFactor=0.0,
        roughnessFactor=0.62,
        doubleSided=False,
    )
    return trimesh.Trimesh(
        vertices=all_v,
        faces=all_f,
        visual=trimesh.visual.TextureVisuals(uv=all_uv, material=mat),
        process=False,
    )


def load_textured_trimesh(path: Path) -> trimesh.Trimesh:
    loaded = trimesh.load(str(path), force="mesh")
    if isinstance(loaded, trimesh.Scene):
        geoms = list(loaded.geometry.values())
        if not geoms:
            raise RuntimeError(f"Empty scene in {path}")
        return geoms[0]
    return loaded


def main() -> int:
    parser = argparse.ArgumentParser(description="Krunked Kartz local RTX 5070 Ti GLB Kart Forge")
    parser.add_argument(
        "--slugs",
        nargs="+",
        default=["josh"],
        help="Racer slugs to forge (or 'all' for all 10 base racers)",
    )
    parser.add_argument(
        "--only",
        type=str,
        default=None,
        help="Comma-separated racer slugs to forge (e.g. --only panyard,violet)",
    )
    parser.add_argument(
        "--input-dir",
        type=Path,
        default=Path(r"C:\Users\alexg\Downloads\kartz-concepts"),
        help="Directory containing studio concept images",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path("public/models/karts"),
        help="Destination directory for game-ready .glb files",
    )
    parser.add_argument(
        "--work-dir",
        type=Path,
        default=FORGE_ROOT / "work",
        help="Outside-repo working directory for cutouts, raw meshes, and QA renders",
    )
    parser.add_argument(
        "--work-tag",
        type=str,
        default="",
        help="Optional suffix for per-slug work subdir (e.g. 'hq-s42') to keep cached experiments separate",
    )
    parser.add_argument("--target-faces", type=int, default=28000, help="Target triangle count (24k-30k recommended)")
    parser.add_argument("--tex-size", type=int, default=2048, help="Preferred embedded PNG albedo texture size (px)")
    parser.add_argument("--steps", type=int, default=48, help="ShapeGen flow-matching steps (45-50)")
    parser.add_argument("--octree", type=int, default=400, help="ShapeGen octree resolution (384-420)")
    parser.add_argument("--seed", type=int, default=42, help="Deterministic RNG seed")
    parser.add_argument(
        "--head-y-frac",
        type=float,
        default=0.62,
        help="Normalized height threshold above which triangles are protected during decimation",
    )
    parser.add_argument(
        "--head-weight",
        type=float,
        default=100.0,
        help="Quadric decimation preservation weight for upper-Y head/face vertices",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Ignore cached shape_decimated.glb and textured_raw.glb and re-forge from scratch",
    )
    parser.add_argument(
        "--yaw-override",
        action="append",
        default=[],
        help="Extra yaw rotation in degrees around +Y, e.g. --yaw-override josh=15",
    )
    parser.add_argument(
        "--reorient-only",
        action="store_true",
        help="Skip AI generation; re-orient and re-export from cached work/<slug>/textured_raw.glb",
    )
    parser.add_argument(
        "--head-sculpt",
        action="store_true",
        help="Composite a high-detail sculpted head from work/head_sculpt/<slug>/head_textured.glb onto the oriented full-vehicle mesh",
    )
    parser.add_argument(
        "--skip-existing",
        action="store_true",
        help="Skip slugs whose final output-dir/<slug>.glb already exists",
    )
    args = parser.parse_args()

    if args.only:
        raw_slugs = [tok.strip().lower() for tok in args.only.replace(" ", ",").split(",") if tok.strip()]
    else:
        raw_slugs = [s.lower() for s in args.slugs]
    slugs: List[str] = list(ROSTER_SLUGS) if "all" in raw_slugs else raw_slugs
    for s in slugs:
        if s not in ROSTER_SLUGS:
            raise ValueError(f"Unknown racer slug '{s}'. Valid: {ROSTER_SLUGS}")

    def slug_work_dir(slug: str) -> Path:
        return args.work_dir / (f"{slug}_{args.work_tag}" if args.work_tag else slug)

    yaw_overrides = parse_yaw_overrides(args.yaw_override)
    args.output_dir.mkdir(parents=True, exist_ok=True)
    args.work_dir.mkdir(parents=True, exist_ok=True)

    active_slugs: List[str] = []
    for s in slugs:
        out_glb = args.output_dir / f"{s}.glb"
        if args.skip_existing and out_glb.exists() and not args.reorient_only and not args.force:
            print(f"[forge] SKIP existing {out_glb}")
            continue
        active_slugs.append(s)

    if not active_slugs:
        print("[forge] Nothing to do.")
        return 0

    import torch

    print(
        f"[forge] GPU: {torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'CPU'} "
        f"| slugs={active_slugs} | octree={args.octree} | steps={args.steps} "
        f"| target_faces={args.target_faces} | head_y={args.head_y_frac} (w={args.head_weight}) "
        f"| tex={args.tex_size}px | seed={args.seed}"
    )

    if not args.reorient_only:
        # ------------------------------------------------------------------
        # Stage 1: Clean background cutouts (CPU/ONNX)
        # ------------------------------------------------------------------
        cutouts: Dict[str, Path] = {}
        for slug in active_slugs:
            sdir = slug_work_dir(slug)
            sdir.mkdir(parents=True, exist_ok=True)
            cut_path = sdir / "cutout.png"
            src_img = find_concept_image(args.input_dir, slug)
            t0 = time.time()
            cut_img = strip_white_studio_bg(src_img, out_size=1024)
            cut_img.save(cut_path)
            cutouts[slug] = cut_path
            print(f"[forge] [{slug}] cutout saved ({time.time() - t0:.1f}s) -> {cut_path}")

        # ------------------------------------------------------------------
        # Stage 2: ShapeGen (Hunyuan3D-DiT v2.0) + Head-Preserving Decimation
        # ------------------------------------------------------------------
        need_shape = [
            s for s in active_slugs if args.force or not (slug_work_dir(s) / "shape_decimated.glb").exists()
        ]
        if need_shape:
            from huggingface_hub import hf_hub_download
            from hy3dgen.shapegen import Hunyuan3DDiTFlowMatchingPipeline

            # Download only the fp16 safetensors + config (avoids 19 GB of duplicate .ckpt weights)
            dit_dir = Path(os.environ["HY3DGEN_MODELS"]) / "tencent" / "Hunyuan3D-2" / "hunyuan3d-dit-v2-0"
            dit_dir.mkdir(parents=True, exist_ok=True)
            for fname in ("config.yaml", "model.fp16.safetensors"):
                if not (dit_dir / fname).exists():
                    hf_hub_download(
                        repo_id="tencent/Hunyuan3D-2",
                        filename=f"hunyuan3d-dit-v2-0/{fname}",
                        local_dir=str(Path(os.environ["HY3DGEN_MODELS"]) / "tencent" / "Hunyuan3D-2"),
                    )

            t_load = time.time()
            print("[forge] Loading Hunyuan3D-2 ShapeGen (hunyuan3d-dit-v2-0, fp16)...")
            pipe_shape = Hunyuan3DDiTFlowMatchingPipeline.from_pretrained(
                "tencent/Hunyuan3D-2",
                subfolder="hunyuan3d-dit-v2-0",
                use_safetensors=True,
                variant="fp16",
                device="cuda",
            )
            print(f"[forge] ShapeGen loaded in {time.time() - t_load:.1f}s")

            for slug in need_shape:
                sdir = slug_work_dir(slug)
                cut_img = Image.open(cutouts[slug]).convert("RGBA")
                gen = torch.Generator(device="cuda").manual_seed(args.seed)
                t0 = time.time()
                raw_mesh = pipe_shape(
                    image=cut_img,
                    num_inference_steps=args.steps,
                    octree_resolution=args.octree,
                    num_chunks=20000,
                    generator=gen,
                    mc_algo="mc",
                )[0]
                raw_faces = len(raw_mesh.faces)
                dec_mesh = clean_and_decimate_mesh(
                    raw_mesh,
                    target_faces=args.target_faces,
                    head_preserve_y_frac=args.head_y_frac,
                    head_weight=args.head_weight,
                )
                dec_path = sdir / "shape_decimated.glb"
                dec_mesh.export(str(dec_path))
                # Report upper-Y head triangle share for QA transparency
                dv = np.asarray(dec_mesh.vertices)
                df = np.asarray(dec_mesh.faces)
                dy_min, dy_max = float(dv[:, 1].min()), float(dv[:, 1].max())
                head_tris = int((dv[df, 1].mean(axis=1) >= dy_min + args.head_y_frac * (dy_max - dy_min)).sum())
                print(
                    f"[forge] [{slug}] shape forged in {time.time() - t0:.1f}s: "
                    f"{raw_faces:,} -> {len(dec_mesh.faces):,} tris (head zone: {head_tris:,} tris)"
                )

            del pipe_shape
            free_cuda()

        # ------------------------------------------------------------------
        # Stage 3: Texture Paint (Hunyuan3D-Paint v2.0 Turbo, CPU-offloaded)
        # ------------------------------------------------------------------
        need_paint = [
            s for s in active_slugs if args.force or not (slug_work_dir(s) / "textured_raw.glb").exists()
        ]
        if need_paint:
            from hy3dgen.texgen import Hunyuan3DPaintPipeline

            t_load = time.time()
            print("[forge] Loading Hunyuan3D-2 Paint (hunyuan3d-paint-v2-0-turbo)...")
            pipe_paint = Hunyuan3DPaintPipeline.from_pretrained(
                "tencent/Hunyuan3D-2",
                subfolder="hunyuan3d-paint-v2-0-turbo",
            )
            # Keep peak VRAM safely inside 12 GB RTX 5070 Ti Laptop GPU
            pipe_paint.enable_model_cpu_offload()
            print(f"[forge] PaintGen loaded in {time.time() - t_load:.1f}s")

            for slug in need_paint:
                sdir = slug_work_dir(slug)
                dec_mesh = load_textured_trimesh(sdir / "shape_decimated.glb")
                cut_img = Image.open(cutouts[slug]).convert("RGBA")
                t0 = time.time()
                tex_mesh = pipe_paint(dec_mesh, image=cut_img)
                raw_tex_path = sdir / "textured_raw.glb"
                tex_mesh.export(str(raw_tex_path))
                print(f"[forge] [{slug}] texture painted in {time.time() - t0:.1f}s -> {raw_tex_path}")
                free_cuda()

            del pipe_paint
            free_cuda()

    # ------------------------------------------------------------------
    # Stage 4: +Z Orientation, Ground Seating, Crisp GLB Export & QA Sheet
    # ------------------------------------------------------------------
    reports: List[Dict[str, object]] = []
    for slug in active_slugs:
        sdir = slug_work_dir(slug)
        raw_tex_path = sdir / "textured_raw.glb"
        if not raw_tex_path.exists():
            raise FileNotFoundError(f"Missing cached textured mesh: {raw_tex_path}")

        tex_mesh = load_textured_trimesh(raw_tex_path)
        extra_yaw = yaw_overrides.get(slug, 0.0)
        oriented, applied_yaw = auto_orient_kart_plus_z(tex_mesh, extra_yaw_deg=extra_yaw)
        if args.head_sculpt:
            head_glb = args.work_dir / "head_sculpt" / slug / "head_textured.glb"
            if not head_glb.exists():
                raise FileNotFoundError(f"Missing sculpted head mesh: {head_glb}")
            head_mesh = load_textured_trimesh(head_glb)
            oriented = composite_sculpted_head(
                oriented,
                head_mesh,
                slug=slug,
                tmp_dir=sdir,
                target_total_faces=args.target_faces,
            )
        out_glb = args.output_dir / f"{slug}.glb"
        info = export_game_glb(oriented, out_glb, slug=slug, tex_size=args.tex_size)
        info["applied_yaw_deg"] = round(applied_yaw, 2)
        info["extra_yaw_deg"] = extra_yaw
        reports.append(info)

        qa_sheet = sdir / "orthoview.png"
        render_orthoview_contact_sheet(oriented, qa_sheet)
        print(
            f"[forge] [{slug}] EXPORTED {out_glb} | {info['mb']} MB | "
            f"{info['triangles']:,} tris | tex={info['tex_size']}px | yaw={applied_yaw:.1f} deg | QA={qa_sheet}"
        )

    summary_path = args.work_dir / "forge-summary.json"
    summary_path.write_text(json.dumps(reports, indent=2), encoding="utf-8")
    print(f"[forge] Done! Summary written to {summary_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
