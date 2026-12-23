# Protagonist 3D Assets Attribution & Replacement Notes

The bundled local character prototype assets in `public/models/` are self-contained inside the repository (no external runtime URLs):

- `protagonist.glb`: Rigged full-body realistic male human mesh with 68-bone Mixamo/RPM-compatible skeleton, 1K PBR skin/normal textures, and 66 ARKit facial morph targets (sourced from the public `met4citizen/TalkingHead` sample `avatarsdk.glb`; note: AvatarSDK sample asset is intended for non-commercial prototyping — before commercial release, drop any commercial Mixamo/Blender/CC0 `.glb` with matching humanoid bones into `public/models/protagonist.glb` with zero code changes).
- `animations/{idle,walk,run,jump}.glb`: Motion-captured masculine humanoid locomotion clips (`M_Standing_Idle_001`, `M_Walk_001`, `M_Run_001`, `M_Walk_Jump_001`) from `readyplayerme/animation-library`.
