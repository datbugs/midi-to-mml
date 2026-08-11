# MIDI → MML (Mabinogi 3-track)

Web tool chuyển file MIDI sang **Mabinogi MML** với đúng 3 part:

`MML@melody,harmony1,harmony2;`

Tham khảo format và giới hạn Compose rank từ cộng đồng Mabinogi / [MabiMML](https://github.com/daderic/MabiMML).

## Chạy local

```bash
npm install
npm run dev
```

Mở URL Vite in ra (thường `http://localhost:5173`).

## Cách dùng

1. Kéo thả / chọn file `.mid`
2. Gán tối đa 3 MIDI track vào **Melody / Harmony 1 / Harmony 2** (hoặc bấm **Auto chọn 3 track**)
3. Nếu 1 track bị chồng nốt (polyphony):
   - **Giữ nốt cao / thấp** — bỏ nốt chồng
   - **Tách 1 track → 3 voice** — tách voice tự động
4. **Copy MML@** rồi trong game: Compose → Read from Clipboard

## Build

```bash
npm run build
npm run preview
```

## Ghi chú

- Mabinogi chỉ phát tối đa **3 nốt cùng lúc** trên một score scroll.
- Rank Compose giới hạn độ dài từng part (Melody / H1 / H2). App hiện gợi ý rank thấp nhất còn vừa.
- Encoder ưu tiên chuỗi ngắn (`L`, `<>`, `Nxx`, `&` ties) nhưng không phải full optimiser như 3MLE / MabiMML.
