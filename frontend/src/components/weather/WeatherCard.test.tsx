import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import { weather } from "@/test/fixtures";
import { WeatherCard } from "./WeatherCard";

const WEATHER = weather();

afterEach(async () => {
  await i18n.changeLanguage("vi");
});

const card = () => screen.getByRole("region", { name: "Thời tiết" });

describe("WeatherCard", () => {
  it("không có dữ liệu thì không hiện gì", () => {
    const { container } = render(<WeatherCard weather={undefined} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("trạng thái trời, nhiệt độ cảm nhận, gió (cấp, hướng, giật), mưa, mây và UV kèm lời khuyên", () => {
    render(<WeatherCard weather={WEATHER} />);
    const c = within(card());
    expect(c.getByText("29,0 °C")).toBeInTheDocument();
    expect(c.getByText("Mưa nhỏ")).toBeInTheDocument();
    expect(c.getByText("Cảm giác như 33,5 °C")).toBeInTheDocument();
    expect(c.getByText(/2,1 m\/s/)).toHaveTextContent("2,1 m/s · cấp 2 (gió nhẹ)");
    expect(c.getByText("Hướng Đông Nam")).toBeInTheDocument();
    expect(c.getByText("5,3 m/s")).toBeInTheDocument();
    expect(c.getByText(/0,4 mm/)).toHaveTextContent("0,4 mm (15 phút qua)");
    expect(c.getByText("87 %")).toBeInTheDocument();
    const uv = screen.getByTestId("weather-uv");
    expect(uv).toHaveClass("weather__uv--high");
    expect(uv).toHaveTextContent("UV 6Cao");
    expect(uv).toHaveTextContent("Hạn chế ra nắng từ 10 đến 16 giờ");
    expect(c.getByRole("link", { name: "Open-Meteo" })).toHaveAttribute("href", "https://open-meteo.com/");
  });

  it("ban đêm: trời quang không gọi là nắng, UV 0 thì báo không có tia UV", () => {
    render(<WeatherCard weather={{ ...WEATHER, condition: "clear", is_day: false, uv_index: 0, uv_level: "low" }} />);
    expect(within(card()).getByText("Trời quang")).toBeInTheDocument();
    expect(screen.getByTestId("weather-uv")).toHaveTextContent("Ban đêm, không có tia UV.");
  });

  it('thiếu số liệu: hiện "—", không có UV thì ẩn khối UV, không hướng gió thì ẩn dòng hướng', () => {
    render(<WeatherCard weather={{ ...WEATHER, wind_speed: null, wind_direction: null, uv_index: null, uv_level: null }} />);
    expect(within(card()).getByText("— m/s", { exact: false })).toBeInTheDocument();
    expect(screen.queryByText(/^Hướng /)).not.toBeInTheDocument();
    expect(screen.queryByTestId("weather-uv")).not.toBeInTheDocument();
  });

  it("tiếng Anh", async () => {
    await i18n.changeLanguage("en");
    render(<WeatherCard weather={{ ...WEATHER, uv_index: 11, uv_level: "extreme" }} />);
    const c = within(screen.getByRole("region", { name: "Weather" }));
    expect(c.getByText("Light rain")).toBeInTheDocument();
    expect(c.getByText("From the southeast")).toBeInTheDocument();
    expect(screen.getByTestId("weather-uv")).toHaveTextContent("UV 11Extreme");
  });
});
