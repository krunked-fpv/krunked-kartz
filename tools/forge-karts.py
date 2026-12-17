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


def clean_and_decimate_mesh(mesh: trimesh.Trimesh, target_faces: int = 16000) -> trimesh.Trimesh:
    """In-memory PyMeshLab floater removal + quadric edge collapse decimation (Windows-safe)."""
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
    tex_size: int = 1024,
    max_mb: float = 4.0,
) -> Dict[str, object]:
    """
    Exports a clean, self-contained binary .glb with embedded 1024px albedo,
    PBRMaterial (metallicFactor=0, roughnessFactor=0.62), smooth normals,
    and zero external CDN / Draco / KTX2 dependencies.
    """
    albedo = extract_albedo_image(mesh)
    if albedo.size != (tex_size, tex_size):
        albedo = albedo.resize((tex_size, tex_size), Image.LANCZOS)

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

    glb_bytes = _build_and_dump(albedo)

    # If PNG-embedded GLB ever exceeds max_mb, re-encode texture as crisp JPEG q=92
    if len(glb_bytes) > int(max_mb * 1024 * 1024):
        import pygltflib

        buf = io.BytesIO()
        albedo.save(buf, format="JPEG", quality=92, optimize=True)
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
    parser.add_argument("--target-faces", type=int, default=16000, help="Target triangle count (8k-20k)")
    parser.add_argument("--tex-size", type=int, default=1024, help="Embedded albedo texture size (px)")
    parser.add_argument("--steps", type=int, default=40, help="ShapeGen flow-matching steps")
    parser.add_argument("--octree", type=int, default=320, help="ShapeGen octree resolution")
    parser.add_argument("--seed", type=int, default=42, help="Deterministic RNG seed")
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
        "--skip-existing",
        action="store_true",
        help="Skip slugs whose final output-dir/<slug>.glb already exists",
    )
    args = parser.parse_args()

    slugs: List[str] = list(ROSTER_SLUGS) if "all" in [s.lower() for s in args.slugs] else [s.lower() for s in args.slugs]
    for s in slugs:
        if s not in ROSTER_SLUGS:
            raise ValueError(f"Unknown racer slug '{s}'. Valid: {ROSTER_SLUGS}")

    yaw_overrides = parse_yaw_overrides(args.yaw_override)
    args.output_dir.mkdir(parents=True, exist_ok=True)
    args.work_dir.mkdir(parents=True, exist_ok=True)

    active_slugs: List[str] = []
    for s in slugs:
        out_glb = args.output_dir / f"{s}.glb"
        if args.skip_existing and out_glb.exists() and not args.reorient_only:
            print(f"[forge] SKIP existing {out_glb}")
            continue
        active_slugs.append(s)

    if not active_slugs:
        print("[forge] Nothing to do.")
        return 0

    import torch

    print(
        f"[forge] GPU: {torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'CPU'} "
        f"| slugs={active_slugs} | target_faces={args.target_faces} | tex={args.tex_size}px"
    )

    if not args.reorient_only:
        # ------------------------------------------------------------------
        # Stage 1: Clean background cutouts (CPU/ONNX)
        # ------------------------------------------------------------------
        cutouts: Dict[str, Path] = {}
        for slug in active_slugs:
            sdir = args.work_dir / slug
            sdir.mkdir(parents=True, exist_ok=True)
            cut_path = sdir / "cutout.png"
            src_img = find_concept_image(args.input_dir, slug)
            t0 = time.time()
            cut_img = strip_white_studio_bg(src_img, out_size=1024)
            cut_img.save(cut_path)
            cutouts[slug] = cut_path
            print(f"[forge] [{slug}] cutout saved ({time.time() - t0:.1f}s) -> {cut_path}")

        # ------------------------------------------------------------------
        # Stage 2: ShapeGen (Hunyuan3D-DiT v2.0) + In-memory Decimation
        # ------------------------------------------------------------------
        need_shape = [s for s in active_slugs if not (args.work_dir / s / "shape_decimated.glb").exists()]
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
                sdir = args.work_dir / slug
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
                dec_mesh = clean_and_decimate_mesh(raw_mesh, target_faces=args.target_faces)
                dec_path = sdir / "shape_decimated.glb"
                dec_mesh.export(str(dec_path))
                print(
                    f"[forge] [{slug}] shape forged in {time.time() - t0:.1f}s: "
                    f"{raw_faces:,} -> {len(dec_mesh.faces):,} tris"
                )

            del pipe_shape
            free_cuda()

        # ------------------------------------------------------------------
        # Stage 3: Texture Paint (Hunyuan3D-Paint v2.0 Turbo, CPU-offloaded)
        # ------------------------------------------------------------------
        need_paint = [s for s in active_slugs if not (args.work_dir / s / "textured_raw.glb").exists()]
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
                sdir = args.work_dir / slug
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
    # Stage 4: +Z Orientation, Ground Seating, 1024px GLB Export & QA Sheet
    # ------------------------------------------------------------------
    reports: List[Dict[str, object]] = []
    for slug in active_slugs:
        sdir = args.work_dir / slug
        raw_tex_path = sdir / "textured_raw.glb"
        if not raw_tex_path.exists():
            raise FileNotFoundError(f"Missing cached textured mesh: {raw_tex_path}")

        tex_mesh = load_textured_trimesh(raw_tex_path)
        extra_yaw = yaw_overrides.get(slug, 0.0)
        oriented, applied_yaw = auto_orient_kart_plus_z(tex_mesh, extra_yaw_deg=extra_yaw)
        out_glb = args.output_dir / f"{slug}.glb"
        info = export_game_glb(oriented, out_glb, slug=slug, tex_size=args.tex_size)
        info["applied_yaw_deg"] = round(applied_yaw, 2)
        info["extra_yaw_deg"] = extra_yaw
        reports.append(info)

        qa_sheet = sdir / "orthoview.png"
        render_orthoview_contact_sheet(oriented, qa_sheet)
        print(
            f"[forge] [{slug}] EXPORTED {out_glb} | {info['mb']} MB | "
            f"{info['triangles']:,} tris | yaw={applied_yaw:.1f} deg | QA={qa_sheet}"
        )

    summary_path = args.work_dir / "forge-summary.json"
    summary_path.write_text(json.dumps(reports, indent=2), encoding="utf-8")
    print(f"[forge] Done! Summary written to {summary_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
