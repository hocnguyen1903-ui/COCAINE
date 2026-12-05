-- Phase 4: Nạp dữ liệu mốc người đại diện và Giấy ủy quyền Bên A (BCONS) theo thời gian

create unique index if not exists idx_bcons_signers_unique
  on public.bcons_signers (company_code, effective_from);

insert into public.bcons_signers (company_code, effective_from, signer_name, role_title, auth_doc)
values
  ('BCONS', '2026-09-21', 'NGUYỄN XUÂN LUẬN', 'Phó Tổng Giám đốc', '25/UQ-BCONS ngày 21/09/2026'),
  ('BCONS', '2026-05-10', 'NGUYỄN XUÂN LUẬN', 'Phó Tổng Giám đốc', '11/UQ-BCONS ngày 10/05/2026'),
  ('BCONS', '2025-06-30', 'NGUYỄN VIẾT ĐẠT', 'Phó Giám đốc Khối thi công', '09/UQ-BCONS ngày 30/06/2025'),
  ('BCONS', '2024-12-28', 'VƯƠNG HUY THĂNG', 'Giám đốc Khối thi công', '25/UQ-BCONS ngày 28/12/2024'),
  ('BCONS', '2024-10-02', 'HỒ KỲ LÂN', 'Giám đốc Khối thi công', '19/UQ-BCONS ngày 02/10/2024'),
  ('BCONS', '2024-05-02', 'NGUYỄN XUÂN LUẬN', 'Giám đốc Khối thi công', '06/UQ-BCONS ngày 02/05/2024'),
  ('BCONS', '2023-08-24', 'NGUYỄN XUÂN LUẬN', 'Giám đốc Khối thi công', '10/UQ-BCONS ngày 24/08/2023'),
  ('BCONS', '2022-06-25', 'NGUYỄN XUÂN LUẬN', 'Giám đốc Khối thi công', '07/2022/UQ-BCONS ngày 25/06/2022')
on conflict (company_code, effective_from) do update set
  signer_name = excluded.signer_name,
  role_title = excluded.role_title,
  auth_doc = excluded.auth_doc;
