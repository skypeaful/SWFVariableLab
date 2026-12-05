# SWF Variable Lab — AwayFL Web Edition

<<<<<<< HEAD
=======
## Chế độ tương thích AwayFL

Player dùng trực tiếp lớp `AVMPlayer` của AwayFL; không sửa prototype AVM1/AVM2, không thay accessor `$Bg...`, không tắt cờ tối ưu trait. Quét object chỉ diễn ra theo yêu cầu, giới hạn khoảng 2.500 object / 5 tầng; khi game đang chạy chỉ đọc lại các hàng đã tìm thấy, không quét đệ quy liên tục.

>>>>>>> c3bc917 (Remove invasive AwayFL hooks and optimize runtime scanning)
Ứng dụng HTML/JavaScript chạy SWF bằng AwayFL, đọc FWS/CWS/ZWS, phân tích tên biến ứng viên và theo dõi/sửa/khóa một số thuộc tính AVM1/AVM2 mà runtime phơi bày.

## A. Đưa mã nguồn lên GitHub bằng trình duyệt

<<<<<<< HEAD
1. Tải và giải nén `SWFVariableLab-AwayFL-Web.zip` trên máy tính/điện thoại.
=======
1. Tải và giải nén `SWFVariableLab-AwayFL-Web-Optimized.zip` trên máy tính/điện thoại.
>>>>>>> c3bc917 (Remove invasive AwayFL hooks and optimize runtime scanning)
2. Tạo repository mới trên GitHub, ví dụ `swf-variable-lab`. Để dễ thao tác, chọn **Public** và không tạo README/.gitignore/license vì project đã có sẵn.
3. Trong repository, chọn **Add file → Upload files**.
4. Upload *các file và thư mục bên trong* `SWFVariableLab-Web`, không upload riêng thư mục cha. Ở cấp gốc repo phải thấy `package.json`, `index.html`, `src/`, `tests/`, `.github/`.
5. Commit lên nhánh `main`.
6. Mở tab **Actions**, chọn workflow **Build and deploy SWF Variable Lab**. Đợi các bước Install, Tests, Build và Deploy đều xanh.
7. Vào **Settings → Pages**. Nếu Source chưa là **GitHub Actions**, chọn GitHub Actions và lưu.
8. URL thường là `https://TEN_TAI_KHOAN.github.io/TEN_REPO/`. Nếu repo tên `TEN_TAI_KHOAN.github.io`, URL là `https://TEN_TAI_KHOAN.github.io/`.

Mỗi lần push commit mới lên `main`, workflow tự cài dependency, chạy test, build Vite và deploy `dist/`.

## B. GitHub Actions workflow

Workflow đã có tại `.github/workflows/deploy-pages.yml`. Nó dùng Node.js 22, `npm install` (vì gói ban đầu chưa kèm `package-lock.json`), `npm test`, `npm run build -- --base=...`, sau đó upload `dist` và deploy GitHub Pages. Không cần tự tạo workflow khác nếu dùng file này.

Nếu workflow báo `npm ci` không có lockfile: file workflow mặc định ở đây không dùng `npm ci`. Nếu bạn tự sửa workflow sang `npm ci`, hãy chạy `npm install` một lần rồi commit `package-lock.json`.

## C. Build và chạy trực tiếp trên Android bằng Termux

Dùng Termux bản mới từ F-Droid hoặc GitHub chính thức; bản Google Play cũ đã ngừng hỗ trợ và có thể lỗi repository.

### C1. Cài công cụ

```bash
pkg update && pkg upgrade -y
pkg install git nodejs-lts npm unzip -y
node -v
npm -v
```

Nếu `nodejs-lts` không có trên mirror, thử `pkg install nodejs npm -y`. Termux có thể tách npm thành package riêng, nên cài `npm` rõ ràng.

### C2. Lấy source từ GitHub

Thay `TEN_TAI_KHOAN` và `TEN_REPO` bằng repository của bạn:

```bash
cd ~
git clone https://github.com/TEN_TAI_KHOAN/TEN_REPO.git
cd TEN_REPO
```

Nếu chỉ có file ZIP trên điện thoại:

```bash
termux-setup-storage
cd ~/storage/downloads
<<<<<<< HEAD
unzip SWFVariableLab-AwayFL-Web.zip -d ~/swflab
=======
unzip SWFVariableLab-AwayFL-Web-Optimized.zip -d ~/swflab
>>>>>>> c3bc917 (Remove invasive AwayFL hooks and optimize runtime scanning)
cd ~/swflab/SWFVariableLab-Web
```

### C3. Cài dependency, test và build

```bash
npm install
npm test
npm run build
```

Build thành công sẽ tạo thư mục `dist/`. Nếu `npm test` hoặc build báo lỗi, dừng ở đó và xem toàn bộ log; không deploy bản build lỗi.

### C4. Mở ứng dụng trên Android

Chạy server preview production:

```bash
npm run preview -- --host 0.0.0.0
```

Mở Chrome trên cùng điện thoại tại:

```text
http://127.0.0.1:4173/
```

Dừng server bằng `Ctrl+C` trong Termux. Nếu chỉ muốn chạy dev server để chỉnh sửa:

```bash
npm run dev -- --host 0.0.0.0
```

Sau đó mở `http://127.0.0.1:5173/`.

### C5. Cập nhật source và build lại

```bash
cd ~/TEN_REPO
git pull
npm install
npm test
npm run build
npm run preview -- --host 0.0.0.0
```

Nếu tải source bằng ZIP, giải nén bản mới hoặc dùng Git để cập nhật dễ hơn.

## D. Chạy bản GitHub Pages trên Android

Sau khi Actions deploy thành công, chỉ cần mở URL Pages bằng Chrome. Không cần cài Node.js/Termux để *sử dụng* trang đã deploy. Node.js chỉ cần nếu muốn tự build trên điện thoại.

Chọn file SWF từ bộ nhớ máy qua nút **Mở SWF**. Trình duyệt xử lý file đã chọn trong phiên làm việc; ứng dụng không tự upload SWF lên GitHub. Không đưa file SWF riêng tư vào repository công khai.

## E. Git push từ Termux (thay cho Upload files trên web)

```bash
cd ~/TEN_REPO
git status
git add .
git commit -m "Add SWF Variable Lab"
git branch -M main
git push -u origin main
```

Nếu repo đã có commit README được tạo trên GitHub và push bị `rejected (fetch first)`, hãy đồng bộ trước:

```bash
git pull --rebase origin main
git push
```

Không dùng `git push --force` trừ khi bạn chủ động muốn ghi đè lịch sử remote.

## F. Lỗi thường gặp

- **Actions không xuất hiện:** kiểm tra file có đúng đường dẫn `.github/workflows/deploy-pages.yml`, không phải `github/workflows`.
- **404 khi mở Pages:** chờ deploy hoàn tất; kiểm tra Settings → Pages; dùng đúng URL có `/TEN_REPO/`.
- **Trang trắng / lỗi tải JS:** kiểm tra workflow build có base path `/$REPO_NAME/`; không build bằng base `/` cho project Pages thông thường.
- **`vite: not found`:** chạy `npm install` trong đúng thư mục có `package.json`.
- **`npm ci` yêu cầu lockfile:** dùng `npm install`, hoặc tạo và commit `package-lock.json` trước khi chuyển qua `npm ci`.
- **Termux báo package repository lỗi:** cập nhật Termux từ nguồn chính thức, chạy `termux-change-repo`, rồi `pkg update && pkg upgrade`.
- **Không mở được `127.0.0.1:4173`:** kiểm tra Termux còn chạy server và log có dòng `Local: http://localhost:4173/`; thử `http://localhost:4173/`.
- **AwayFL không chạy một SWF cụ thể:** build/deploy thành công chỉ chứng minh ứng dụng web đã được đóng gói. Nó không chứng minh mọi SWF/API Flash tương thích; kiểm tra console/log và giới hạn runtime trong `AWAYFL_SOURCE.md`.

## G. Kiểm thử và giới hạn

<<<<<<< HEAD
`npm test` chạy test parser FWS/CWS và test unit hook AVM1/AVM2. Test hook dùng fixture mô phỏng API, không thay thế thử nghiệm trên AwayFL Player thật. Các biến local/register/operand stack và thuộc tính không được runtime phơi bày vẫn không thể bảo đảm sửa được.
=======
`npm test` chạy kiểm thử parser và bộ quét runtime. Bản này không cài hook toàn cục lên AVM1/AVM2; việc dò biến là snapshot có giới hạn và chỉ chạy khi bắt đầu game hoặc người dùng bấm Dò lại. Giá trị local/register/operand stack và thuộc tính không được runtime phơi bày vẫn không thể bảo đảm sửa được. Lock chỉ là cơ chế ghi lại giá trị theo chu kỳ 300 ms khi người dùng chủ động bật, không phải VM write barrier.
>>>>>>> c3bc917 (Remove invasive AwayFL hooks and optimize runtime scanning)

Chỉ chạy SWF bạn tin cậy. ActionScript có thể thực hiện hành vi không mong muốn trong runtime trình duyệt.
