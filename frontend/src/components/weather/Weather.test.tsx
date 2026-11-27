import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import { weather } from "@/test/fixtures";
import { WeatherDetails } from "./WeatherDetails";
import { WeatherGlass } from "./WeatherGlass";
import { WeatherIcon } from "./WeatherIcon";

afterEach(async () => {
  await i18n.changeLanguage("vi");
});

const details = () => screen.getByRole("region", { name: "Thông số thời tiết tại Trạm A" });

describe("WeatherGlass (khối kính mờ đầu trang)", () => {
  it("không có dữ liệu thì không hiện gì", () => {
    const { container } = render(<WeatherGlass weather={undefined} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("nhiệt độ, trạng thái trời, cảm giác như, gió kèm hướng, UV; không có độ ẩm; dẫn xuống mục chi tiết", () => {
    render(<WeatherGlass weather={weather()} />);
    const link = screen.getByRole("link", { name: /Mưa nhỏ/ });
    expect(link).toHaveAttribute("href", "#weather-details");
    expect(link).toHaveTextContent("29°C");
    expect(link).toHaveTextContent("Cảm giác như34°C");
    expect(link).toHaveTextContent("2,1 m/s · ĐN");
    expect(link).toHaveTextContent("6 · Cao");
    expect(link).not.toHaveTextContent(/Độ ẩm/);
  });
});

describe("WeatherDetails (lưới thông số)", () => {
  it("không có dữ liệu thì không hiện gì", () => {
    const { container } = render(<WeatherDetails weather={undefined} stationName="Trạm A" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("gió (hướng, tốc độ, cấp), gió giật, cảm giác như, mây, mưa, UV (thanh màu + lời khuyên); không có độ ẩm", () => {
    render(<WeatherDetails weather={weather()} stationName="Trạm A" />);
    const r = details();
    expect(r).toHaveAttribute("id", "weather-details");
    expect(within(r).getByText("Mưa nhỏ")).toBeInTheDocument();
    const wind = screen.getByTestId("wx-wind");
    expect(wind).toHaveTextContent("135° Đông Nam");
    expect(wind).toHaveTextContent("2,1 m/s (8 km/h)");
    expect(wind).toHaveTextContent("cấp 2 · gió nhẹ");
    expect(screen.getByTestId("wx-gusts")).toHaveTextContent("5,3 m/scấp 3 · gió nhẹ");
    expect(screen.getByTestId("wx-feels")).toHaveTextContent("33,5 °CNhiệt độ thực 29,0 °C");
    expect(screen.getByTestId("wx-cloud")).toHaveTextContent("87 %");
    expect(screen.getByTestId("wx-rain")).toHaveTextContent("0,4 mm(15 phút qua)");
    const uv = screen.getByTestId("weather-uv");
    expect(uv).toHaveClass("wx-tile--uv-high");
    expect(uv).toHaveTextContent("6 Cao");
    expect(uv).toHaveTextContent("Hạn chế ra nắng từ 10 đến 16 giờ");
    expect(uv.querySelector<HTMLElement>(".wx-uvbar__mark")!.style.left).toBe(`${(6 / 11) * 100}%`);
    expect(r).not.toHaveTextContent(/Độ ẩm/);
    expect(within(r).getByRole("link", { name: "Open-Meteo" })).toHaveAttribute("href", "https://open-meteo.com/");
  });

  it("ban đêm: trời quang không gọi là nắng, UV 0 thì báo không có tia UV", () => {
    render(<WeatherDetails weather={weather({ condition: "clear", is_day: false, uv_index: 0, uv_level: "low" })} stationName="Trạm A" />);
    expect(within(details()).getByText("Trời quang")).toBeInTheDocument();
    expect(screen.getByTestId("weather-uv")).toHaveTextContent("Ban đêm, không có tia UV.");
  });

  it('thiếu số liệu: "—", không có UV thì ẩn ô UV, không hướng gió thì la bàn không có kim', () => {
    render(<WeatherDetails weather={weather({ wind_speed: null, wind_direction: null, uv_index: null, uv_level: null })} stationName="Trạm A" />);
    expect(screen.getByTestId("wx-wind")).toHaveTextContent("Hướng gió—");
    expect(screen.getByTestId("wx-wind").querySelector(".wx-compass__needle")).toBeNull();
    expect(screen.queryByTestId("weather-uv")).not.toBeInTheDocument();
  });

  it("tiếng Anh", async () => {
    await i18n.changeLanguage("en");
    render(<WeatherDetails weather={weather({ uv_index: 11, uv_level: "extreme", wind_direction: 270 })} stationName="Station A" />);
    expect(screen.getByRole("region", { name: "Weather at Station A" })).toHaveTextContent("Light rain");
    expect(screen.getByTestId("wx-wind")).toHaveTextContent("270° west");
    expect(screen.getByTestId("weather-uv")).toHaveTextContent("11 Extreme");
  });
});

describe("WeatherIcon", () => {
  const icon = (condition: Parameters<typeof WeatherIcon>[0]["condition"], isDay = true) =>
    render(<WeatherIcon condition={condition} isDay={isDay} />).container.querySelector("svg")!;

  it("trời nắng có mặt trời, ban đêm thay bằng trăng (mask lưỡi liềm)", () => {
    expect(icon("clear").querySelector(".wx-sun")).not.toBeNull();
    const night = icon("clear", false);
    expect(night.querySelector(".wx-sun")).toBeNull();
    expect(night.querySelector("mask")).not.toBeNull();
  });

  it("mưa to nhiều giọt hơn mưa vừa; dông có tia sét; chỉ để trang trí (aria-hidden)", () => {
    expect(icon("heavy_rain").querySelectorAll(".wx-drop")).toHaveLength(4);
    expect(icon("rain").querySelectorAll(".wx-drop")).toHaveLength(3);
    const storm = icon("thunderstorm");
    expect(storm.querySelector('path[fill="#facc15"]')).not.toBeNull();
    expect(storm).toHaveAttribute("aria-hidden", "true");
  });

  it("hai biểu tượng cùng trang không trùng id gradient", () => {
    const { container } = render(<><WeatherIcon condition="clear" isDay /><WeatherIcon condition="clear" isDay /></>);
    const ids = [...container.querySelectorAll("radialGradient")].map((g) => g.id);
    expect(new Set(ids).size).toBe(2);
  });
});
