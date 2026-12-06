# services/vision (Sprints 8–9)

Python GPU service for:

- floor plan recognition: segmentation of walls, doors and windows, plus OpenCV vectorisation
  (Sprint 8)
- room photo reconstruction: depth, layout and segmentation (Sprint 9)

Like `services/ai`, it is reached only through NestJS jobs, never from the browser. It is
intentionally empty in Sprint 0.
