export const workspace = {
  name: "Studio Aurora",
  project: "Ra mắt thanh toán một chạm",
  brief:
    "Ra mắt thanh toán một chạm vào thứ Sáu. Bắt buộc có kiểm thử thanh toán, giám sát lỗi và phương án quay lui. QA có thể chạy song song với phần giám sát.",
  members: ["Minh · Kỹ thuật", "Linh · QA", "An · Sản phẩm"],
};

export const tasks = [
  { id: "spec", title: "Chốt kịch bản thanh toán", owner: "An", day: "Thứ Hai", dependsOn: [] },
  {
    id: "integration",
    title: "Tích hợp cổng thanh toán",
    owner: "Minh",
    day: "Thứ Ba",
    dependsOn: ["spec"],
  },
  {
    id: "qa",
    title: "Kiểm thử thanh toán từ đầu đến cuối",
    owner: "Linh",
    day: "Thứ Năm",
    dependsOn: ["integration"],
  },
  {
    id: "monitor",
    title: "Bật giám sát lỗi thanh toán",
    owner: "Minh",
    day: "Thứ Năm",
    dependsOn: ["spec"],
  },
  {
    id: "release",
    title: "Mở cho khách hàng",
    owner: "An",
    day: "Thứ Sáu",
    dependsOn: ["qa", "monitor"],
  },
];

export const plannerSteps = [
  {
    title: "Đọc brief và xác định tiêu chí ra mắt",
    summary: "Trích mốc thứ Sáu và hai điều kiện trước khi mở cho khách hàng.",
    output: "Mốc phát hành · Thứ Sáu",
  },
  {
    title: "Dựng đường găng",
    summary: "QA cần tích hợp xong. Giám sát có thể chạy song song để giữ lịch.",
    output: "Tích hợp → QA → Phát hành",
  },
  {
    title: "Phân công theo năng lực",
    summary: "Minh phụ trách tích hợp và giám sát, Linh xác nhận chất lượng, An quyết định mở.",
    output: "5 task · 3 thành viên",
  },
  {
    title: "Chuẩn bị bản kế hoạch để duyệt",
    summary: "Đặt QA và giám sát làm điều kiện phát hành. Giữ bản gốc để có thể quay lui.",
    output: "Kế hoạch sẵn sàng để áp dụng",
  },
];

export const options = [
  {
    id: "keep",
    title: "Giữ lịch thứ Sáu",
    day: "Thứ Sáu",
    change:
      "Chạy kiểm thử với cổng dự phòng vào thứ Năm. Thêm bước xác nhận thủ công trước khi mở.",
    tradeoff: "Giữ được lịch. Minh cần xác nhận thêm một lần.",
    task: {
      id: "backup",
      title: "Tích hợp cổng dự phòng",
      owner: "Minh",
      day: "Thứ Tư",
      dependsOn: ["spec"],
    },
  },
  {
    id: "delay",
    title: "Dời sang thứ Hai",
    day: "Thứ Hai tuần sau",
    change: "Khôi phục tích hợp vào thứ Sáu và dành thêm một ngày cho QA.",
    tradeoff: "QA có thêm thời gian. Mốc phát hành dời sang tuần sau.",
    task: {
      id: "recover",
      title: "Khôi phục tích hợp cổng thanh toán",
      owner: "Minh",
      day: "Thứ Sáu",
      dependsOn: ["spec"],
    },
  },
] as const;

export function downstreamTaskIds(removed: string) {
  const affected = new Set([removed]);
  for (let previous = 0; previous !== affected.size; ) {
    previous = affected.size;
    for (const task of tasks) {
      if (task.dependsOn.some((dependency) => affected.has(dependency))) affected.add(task.id);
    }
  }
  affected.delete(removed);
  return affected;
}
