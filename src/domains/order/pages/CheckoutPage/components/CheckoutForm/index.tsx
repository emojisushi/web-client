import {
  FlexBox,
  Input,
  SegmentedControl,
  Dropdown,
  SkeletonWrap,
  Trans,
  Checkbox,
  InfoSvg,
  SvgIcon,
  AnimatedTooltip,
} from "~components";
import { useTranslation } from "react-i18next";
import { useFormik } from "formik";
import * as Yup from "yup";
import { useLocation, useNavigate } from "react-router-dom";
import * as S from "./styled";
import {
  ICity,
  IDistrict,
  IPaymentMethod,
  IProduct,
  IShippingMethod,
  ISpot,
  IUser,
  PaymentMethodCodeEnum,
  ShippingMethodCodeEnum,
} from "@layerok/emojisushi-js-sdk";
import {
  ChangeEvent,
  Dispatch,
  ReactElement,
  SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Cart } from "~domains/cart/cart.query";
import axios, { AxiosError } from "axios";
import { observer } from "mobx-react";
import { ModalIDEnum } from "~common/modal.constants";
import { DRAFT_ORDER_LS_KEY } from "~common/constants";
import { ROUTES } from "~routes";
import { isValidUkrainianPhone, getUserFullName } from "~domains/order/utils";
import { useShowModal } from "~modal";
import { Button } from "~common/ui-components/Button/Button";
import {
  getFromLocalStorage,
  removeFromLocalStorage,
  setToLocalStorage,
} from "~utils/ls.utils";
import { EmojisushiAgent } from "~lib/emojisushi-js-sdk";
import { unformat, useMask, format } from "@react-input/mask";
import { composeRefs } from "~utils/ref";
import { Autocomplete } from "~components/Autocomplete";
import { addressQuery } from "~domains/order/address.query";
import { checkoutFormQuery } from "~domains/order/order.query";
import {
  bonusOptionsQuery,
  clientBonusQuery,
  userBonusQuery,
} from "~domains/order/bonus.query";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isClosed } from "~utils/time.utils";
import { appConfig } from "~config/app";
import { useSmsVerification } from "~hooks/useSmsVerification";
import { CheckoutRecommended } from "../CheckoutRecommended";
import { getNewProductPrice } from "~domains/product/product.utils";
import { BonusAmountInput } from "./components/BonusAmountInput";
import { posterPromotionsQuery } from "~domains/promotions/poster-promotions.query";
import {
  getAvailableDiscount,
  getCartDiscount,
  getCartGifts,
  OrderType,
  PromotionPreference,
} from "~domains/promotions/cart-gifts";
import { useKyivTime } from "~domains/promotions/promotion-window";
import {
  PurchaseData,
  savePendingPurchase,
  trackPurchase,
} from "~lib/analytics";
import {
  BonusInfoTooltipContent,
  BonusUnavailableReason,
} from "./components/BonusInfoTooltipContent";

// 1021.2 -> "1021.20", 406 -> "406": two decimals only when there are kopecks
const formatUAH = (amount: number) => {
  const rounded = Math.round(amount * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
};

type TCheckoutFormProps = {
  loading?: boolean | undefined;
  user?: IUser | undefined;
  cart?: Cart | undefined;
  shippingMethods?: IShippingMethod[] | undefined;
  paymentMethods?: IPaymentMethod[] | undefined;
  spots?: ISpot[];
  city?: ICity;
  addressAutocomplete?: boolean;
  onRedirectToThankYouPage?: () => void;
  unavailableCategories?: number[] | undefined;
  setUnavailableCategories?: Dispatch<SetStateAction<number[]>> | undefined;
  unavailableProducts?: number[] | undefined;
  setUnavailableProducts?: Dispatch<SetStateAction<number[]>> | undefined;
  // takeaway / courier as chosen in the form, so the cart can show the gifts
  // of promotions that apply only to one of them
  onOrderTypeChange?: (orderType: OrderType | undefined) => void;
  // the gift-or-discount choice, so the cart shows the same
  onPromotionPreferenceChange?: (
    preference: PromotionPreference | undefined
  ) => void;
};

// todo: mark optional fields instead of marking required fields

enum FormNames {
  SpotId = "spot_id",
  DistrictId = "district_id",
  ShippingMethodCode = "shipping_method_code",
  PaymentMethodCode = "payment_method_code",
  HouseType = "house_type",
  Change = "change",
  Street = "street",
  House = "house",
  Apartment = "apartment",
  Entrance = "entrance",
  Floor = "floor",
  Name = "name",
  Phone = "phone",
  Sticks = "sticks",
  TrainingSticks = "training_sticks",
  NoCutlery = "no_cutlery",
  Comment = "comment",
  DontCall = "dont_call",
}

const fieldSortOrderMap: Record<keyof FormValues, number> = {
  shipping_method_code: 1,
  spot_id: 2,
  district_id: 2,
  house_type: 3,
  street: 4,
  house: 5,
  apartment: 6,
  entrance: 7,
  floor: 8,
  name: 9,
  phone: 10,
  no_cutlery: 11,
  sticks: 12,
  training_sticks: 13,
  comment: 14,
  payment_method_code: 15,
  change: 16,
  dont_call: 17,
};

const localStorageKeys = {
  draftOrder: DRAFT_ORDER_LS_KEY,
};

enum HouseType {
  PrivateHouse = "private_house",
  HighRiseBuilding = "high_rise_building",
}

const first = (array) => {
  return array[0];
};

type FormValues = {
  name: string;
  phone: string;
  street: number | string;
  house: string;
  apartment: string;
  entrance: string;
  floor: string;
  comment: string;
  sticks: string;
  training_sticks: string;
  no_cutlery: boolean;
  change: string;
  payment_method_code: PaymentMethodCodeEnum;
  shipping_method_code: ShippingMethodCodeEnum;
  house_type: HouseType;
  spot_id: number | undefined;
  district_id: number | undefined;
  dont_call: boolean;
};

type ErrorResponse = {
  errors?: {
    firstname: string[];
    lastname: string[];
    phone: string[];
    email: string[];
    shipping_method_id: string[];
    payment_method_id: string[];
    spot_id: string[];
    address: string[];
    bonusesToUse: string[];
    out_of_stock: string[];
    [key: string]: string[];
  };
  message: string;
};

const toDateTimeLocalValue = (date: Date) => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const DELIVERY_TIME_STEP_MINUTES = 15;

const pad2 = (n: number) => String(n).padStart(2, "0");

const roundUpToStep = (date: Date) => {
  const stepMs = DELIVERY_TIME_STEP_MINUTES * 60 * 1000;
  return new Date(Math.ceil(date.getTime() / stepMs) * stepMs);
};

const phoneMaskOptions = {
  mask: "+38(___) ___-__-__",
  replacement: { _: /\d/ },
  showMask: true,
  track: ({ inputType, data }) => {
    if (inputType === "insert") {
      if (data.startsWith("+38")) {
        data = data.slice(3);
      }
    }
    return data;
  },
};

export const CheckoutForm = observer(
  ({
    cart,
    shippingMethods,
    paymentMethods,
    user,
    city,
    spots: spotsRes,
    loading = false,
    addressAutocomplete = false,
    onRedirectToThankYouPage,
    unavailableCategories,
    setUnavailableCategories,
    unavailableProducts,
    setUnavailableProducts,
    onOrderTypeChange,
    onPromotionPreferenceChange,
  }: TCheckoutFormProps) => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const location = useLocation();

    const [recommendedProducts, setRecommendedProducts] = useState<IProduct[]>(
      []
    );

    const showModal = useShowModal();
    const phoneInputRef = useMask(phoneMaskOptions);
    const { data: addresses, isLoading: _isAddressLoading } = useQuery({
      ...addressQuery(city?.slug),
      enabled: !!addressAutocomplete,
    });
    const isAddressLoading = addressAutocomplete ? _isAddressLoading : false;

    const queryClient = useQueryClient();
    const isCallCenterAdmin = !!user?.is_call_center_admin;
    const canUseOwnBonuses = !!user && !isCallCenterAdmin;

    const { data: bonusOptions } = useQuery(bonusOptionsQuery);
    // Poster promotions: the gifts and the discount shown are sent with the order
    // (expected_promotions, worked out below once the shipping method is known).
    // The shared clock keeps this in step with what CheckoutCart shows.
    const { data: posterPromotions } = useQuery(posterPromotionsQuery);
    const kyivNow = useKyivTime();
    // set during render below, read by the bonus handlers
    const bonusLimitRef = useRef(0);
    const { data: userBonus } = useQuery({
      ...userBonusQuery,
      enabled: canUseOwnBonuses,
      staleTime: 0,
    });

    // call-center admins spend the bonuses of the client whose phone is entered in the form
    const [clientPhone, setClientPhone] = useState("");
    // admin override of the backend-computed delivery time
    const [markAsCallCenterOrder, setMarkAsCallCenterOrder] = useState(true);
    const [orderError, setOrderError] = useState("");
    const [deliveryDate, setDeliveryDate] = useState("");
    const [deliveryHour, setDeliveryHour] = useState("");
    const [deliveryMinute, setDeliveryMinute] = useState("");
    const earliestDeliverySlot = toDateTimeLocalValue(
      roundUpToStep(new Date())
    );
    const isSlotTooEarly = (date: string, hour: string, minute: string) =>
      !!date && `${date}T${hour}:${minute}` < earliestDeliverySlot;
    const lastMinuteSlot = pad2(60 - DELIVERY_TIME_STEP_MINUTES);
    const deliveryHourOptions = [];
    for (let h = 0; h < 24; h++) {
      const hour = pad2(h);
      // hide hours whose last slot has already passed
      if (!isSlotTooEarly(deliveryDate, hour, lastMinuteSlot)) {
        deliveryHourOptions.push({ label: hour, value: hour });
      }
    }
    const deliveryMinuteOptions = [];
    for (let m = 0; m < 60; m += DELIVERY_TIME_STEP_MINUTES) {
      const minute = pad2(m);
      if (
        !deliveryHour ||
        !isSlotTooEarly(deliveryDate, deliveryHour, minute)
      ) {
        deliveryMinuteOptions.push({ label: minute, value: minute });
      }
    }
    const resetDeliveryTimeIfPast = (
      date: string,
      hour: string,
      minute: string
    ) => {
      if (hour && isSlotTooEarly(date, hour, lastMinuteSlot)) {
        setDeliveryHour("");
        setDeliveryMinute("");
      } else if (hour && minute && isSlotTooEarly(date, hour, minute)) {
        setDeliveryMinute("");
      }
    };
    const { data: clientBonus, isFetching: isClientBonusFetching } = useQuery({
      ...clientBonusQuery(clientPhone),
      enabled: isCallCenterAdmin && !!clientPhone,
      staleTime: 0,
    });

    const bonusSource = useMemo(() => {
      if (!bonusOptions?.bonus_enabled_web) {
        return null;
      }
      if (isCallCenterAdmin) {
        if (!clientPhone || !clientBonus?.found) {
          return null;
        }
        return {
          available: clientBonus.balance,
          maxBonus: clientBonus.max_bonus,
          excludedCategoryIds: clientBonus.excluded_category_ids,
        };
      }
      if (!userBonus?.enabled) {
        return null;
      }
      return {
        available: userBonus.available,
        maxBonus: bonusOptions.max_bonus,
        excludedCategoryIds: bonusOptions.excluded_category_ids,
      };
    }, [bonusOptions, userBonus, clientBonus, clientPhone, isCallCenterAdmin]);

    const usableBonuses = useMemo(() => {
      if (!bonusSource || !cart) {
        return 0;
      }
      const eligibleTotal = cart.items
        .filter(
          (item) =>
            !item.product.categories.some((category) =>
              bonusSource.excludedCategoryIds.includes(category.id)
            )
        )
        .reduce(
          (sum, item) =>
            sum +
            (getNewProductPrice(item.product, item.variant)?.price ?? 0) *
              item.quantity,
          0
        );
      const maxSpendable = Math.floor(
        (eligibleTotal * bonusSource.maxBonus) / 100
      );
      return Math.min(maxSpendable, bonusSource.available);
    }, [bonusSource, cart]);

    const usableBonusesUAH = Math.floor(usableBonuses / 100);

    const [useBonuses, setUseBonuses] = useState(false);
    const [bonusAmount, setBonusAmount] = useState("");
    // the gift or the discount, when the cart gets both
    const [promotionChoice, setPromotionChoice] =
      useState<PromotionPreference>("gift");
    const [bonusError, setBonusError] = useState("");

    // The handlers read the full limit (bonusLimitUAH, worked out further down
    // once the shipping method, address and discount are known) through a ref.
    const handleUseBonusesChange = (checked: boolean) => {
      setUseBonuses(checked);
      setBonusError("");
      if (checked) {
        setBonusAmount(bonusLimitRef.current + "");
      } else {
        setBonusAmount("");
      }
    };

    const handleBonusAmountChange = (e: ChangeEvent<HTMLInputElement>) => {
      const value = e.target.value;
      if (value === "") {
        setBonusAmount("");
        return;
      }
      const clamped = Math.max(0, Math.min(+value, bonusLimitRef.current));
      setBonusAmount(clamped + "");
    };

    const showBonuses = !!bonusSource && usableBonusesUAH > 0;

    let bonusUnavailableReason: BonusUnavailableReason | undefined;
    if (!loading && bonusOptions?.bonus_enabled_web && !showBonuses) {
      if (!user) {
        bonusUnavailableReason = "login";
      } else if (isCallCenterAdmin) {
        if (!clientPhone) {
          bonusUnavailableReason = "enter_phone";
        } else if (!isClientBonusFetching) {
          if (!clientBonus?.found) {
            bonusUnavailableReason = "client_not_found";
          } else {
            bonusUnavailableReason =
              Math.floor(clientBonus.balance / 100) <= 0
                ? "no_balance"
                : "not_applicable";
          }
        }
      } else if (userBonus?.enabled) {
        bonusUnavailableReason =
          Math.floor(userBonus.available / 100) <= 0
            ? "no_balance"
            : "not_applicable";
      }
    }

    const bonusInfoIcon = (
      <span
        style={{
          display: "inline-flex",
          flexShrink: 0,
          marginLeft: "4px",
          verticalAlign: "middle",
          cursor: "pointer",
        }}
      >
        <SvgIcon width="20px" color={"#999"} style={{ cursor: "pointer" }}>
          <InfoSvg />
        </SvgIcon>
      </span>
    );

    const renderBonusTooltip = (
      trigger: ReactElement,
      reason?: BonusUnavailableReason,
      openOnClick = false
    ) => (
      <AnimatedTooltip
        placement={"top-start"}
        openOnClick={openOnClick}
        label={
          <BonusInfoTooltipContent
            maxBonus={bonusSource?.maxBonus ?? bonusOptions?.max_bonus ?? 0}
            unavailableReason={reason}
          />
        }
      >
        {trigger}
      </AnimatedTooltip>
    );

    const TakeAwaySchema = Yup.object().shape({
      phone: Yup.string()
        // todo: show more user friendly validation errors
        .required(t("validation.required"))
        .test(
          "is-possible-phone-number",
          () => t("checkout.form.validation.phone.uk_format"),
          isValidUkrainianPhone
        ),
      spot_id: Yup.number().required(t("validation.required")),
    });

    const CourierSchema = Yup.object().shape({
      phone: Yup.string()
        .required(t("validation.required"))
        .test(
          "is-possible-phone-number",
          () => t("checkout.form.validation.phone.uk_format"),
          isValidUkrainianPhone
        ),
      street: Yup.string().nullable().required(t("validation.required")),
      house: Yup.string().required(t("validation.required")),
      district_id: Yup.number().required(t("validation.required")),
    });

    const CourierSchemaHighRiseBuilding = Yup.object().shape({
      phone: Yup.string()
        .required(t("validation.required"))
        .test(
          "is-possible-phone-number",
          () => t("checkout.form.validation.phone.uk_format"),
          isValidUkrainianPhone
        ),
      street: Yup.string().nullable().required(t("validation.required")),
      house: Yup.string().required(t("validation.required")),
      apartment: Yup.string().required(t("validation.required")),
      entrance: Yup.string().required(t("validation.required")),
      floor: Yup.number().required(t("validation.required")),
      district_id: Yup.number().required(t("validation.required")),
    });
    const getValidationSchema = (values: FormValues) => {
      if (
        values.house_type === HouseType.HighRiseBuilding &&
        values.shipping_method_code === ShippingMethodCodeEnum.Courier
      ) {
        return CourierSchemaHighRiseBuilding;
      }
      if (values.shipping_method_code === ShippingMethodCodeEnum.Courier) {
        return CourierSchema;
      }

      return TakeAwaySchema;
    };

    const wayforpayFormContainer = useRef(null);

    const spots = (city?.spots || []).map((spot) => ({
      label: spot.name,
      value: spot.id,
      disabledText: t("checkout.temporarilyUnavailable"),
      disabled: !user?.is_call_center_admin && spot.temporarily_unavailable,
    }));
    const districts = (city?.districts || []).map((district) => ({
      label: district.name,
      value: district.id,
      disabledText: t("checkout.temporarilyUnavailable"),
      disabled:
        !user?.is_call_center_admin && district.spot.temporarily_unavailable,
    }));
    const [smsError, setSmsError] = useState<string>("");

    const initialValues: FormValues = {
      name: user && !user.is_call_center_admin ? getUserFullName(user) : "",
      //   phone: user && !user.is_call_center_admin ? user.phone || "+38" : "+38",
      street: "",
      house: "",
      apartment: "",
      entrance: "",
      floor: "",
      comment: "",
      sticks: "",
      training_sticks: "",
      no_cutlery: false,
      change: "",
      payment_method_code: PaymentMethodCodeEnum.Cash,
      shipping_method_code: ShippingMethodCodeEnum.Takeaway,
      house_type: HouseType.PrivateHouse,
      // if only one spot or district is available, then choose it by default
      spot_id: spots.length === 1 ? spots[0].value : undefined,
      district_id:
        districts.length === 1 || addressAutocomplete
          ? districts[0].value
          : undefined,
      dont_call: false,
      ...(getFromLocalStorage(localStorageKeys.draftOrder) || {}),
    };
    const fieldsRef = useRef<Record<keyof FormValues, HTMLElement | null>>({
      phone: null,
      street: null,
      house: null,
      apartment: null,
      entrance: null,
      floor: null,
      district_id: null,
      name: null,
      spot_id: null,
      sticks: null,
      training_sticks: null,
      no_cutlery: null,
      change: null,
      payment_method_code: null,
      house_type: null,
      shipping_method_code: null,
      comment: null,
      dont_call: null,
    });
    const handleSubmit = async (values: typeof initialValues) => {
      formik.setErrors({});
      setBonusError("");
      setOrderError("");
      if (addressAutocomplete && !selectedAddress?.spotName) {
        formik.setFieldError("street", "Ваша адреса не обслуговується");
      }
      if (isOnlinePaymentMethod && !phoneConfirmed) {
        setSmsError(t("phone.confirm"));
        return;
      }

      const {
        phone,
        name,
        payment_method_code,
        shipping_method_code,
        change,
        comment,
        sticks,
        training_sticks,
        no_cutlery,
        spot_id,
        district_id,
        street,
        house,
        apartment,
        entrance,
        floor,
      } = values;

      const [firstname, ...restOfName] = name.trim().split(/\s+/);
      const lastname = restOfName.join(" ") || undefined;
      // the flat fields are hidden for a private house but keep their values
      const isFlat =
        !isTakeawayShipmentMethod &&
        values.house_type === HouseType.HighRiseBuilding;
      let address;
      let addressDetails;
      if (addressAutocomplete) {
        address = street;
        addressDetails = [["Будинок", house]];
        if (isFlat) {
          addressDetails = [
            ...addressDetails,
            ["Квартира", apartment],
            ["Під'їзд", entrance],
            ["Поверх", floor],
          ];
        }

        addressDetails = addressDetails
          .filter(([label, value]) => !!value)
          .map(([label, value]) => `${label}: ${value}`)
          .join(", ");
      } else {
        address = [
          ["Вулиця", street],
          ["Будинок", house],
          ...(isFlat
            ? [
                ["Квартира", apartment],
                ["Під'їзд", entrance],
                ["Поверх", floor],
              ]
            : []),
        ]
          .filter(([label, value]) => !!value)
          .map(([label, value]) => `${label}: ${value}`)
          .join(", ");
      }
      const district = city?.districts.find(
        (district) => district.id === district_id
      );
      const resultant_spot_id = isTakeawayShipmentMethod
        ? spot_id
        : district.spot.id;

      const paymentMethod = paymentMethods.find(
        (method) => method.code === payment_method_code
      );
      const shippingMethod = shippingMethods.find(
        (method) => method.code === shipping_method_code
      );
      let _comment = comment;
      if (isOnlinePaymentMethod && formik.values[FormNames.DontCall]) {
        _comment = "Не передзвонювати " + comment;
      }
      if (isCallCenterAdmin && markAsCallCenterOrder) {
        _comment = "Кол Центр " + _comment;
      }
      const bonusesToUse =
        useBonuses && bonusesUsable
          ? Math.max(
              0,
              Math.min(
                Math.floor((+bonusAmount || 0) * 100),
                usableBonuses,
                bonusLimitUAH * 100,
                bonusSource?.available ?? 0
              )
            )
          : 0;
      try {
        const res = await EmojisushiAgent.placeOrderV2({
          phone: unformat(phone, phoneMaskOptions),
          firstname,
          lastname,
          email: user ? user.email : "",

          address: isTakeawayShipmentMethod ? undefined : address,
          address_details: isTakeawayShipmentMethod
            ? undefined
            : addressDetails,
          payment_method_id: paymentMethod.id,
          shipping_method_id: shippingMethod.id,
          spot_id: resultant_spot_id,
          house_type: isTakeawayShipmentMethod ? undefined : values.house_type,
          house: isTakeawayShipmentMethod ? undefined : values.house,
          floor: isFlat ? values.floor : undefined,
          apartment: isFlat ? values.apartment : undefined,
          entrance: isFlat ? values.entrance : undefined,

          // the field is hidden for other payments but keeps what was typed
          change: isCashPaymentMethod ? change : "",
          sticks: +sticks,
          training_sticks: +training_sticks,
          no_cutlery,
          comment: _comment,
          bonuses_to_use: bonusesToUse > 0 ? bonusesToUse : undefined,
          delivery_time:
            isCallCenterAdmin && deliveryDate && deliveryHour && deliveryMinute
              ? `${deliveryDate} ${deliveryHour}:${deliveryMinute}:00`
              : undefined,
          expected_promotions: expectedPromotions,
          promotion_choice: promotionPreference,
          cart: {
            items: cart.items.map((item) => ({
              id: item.product.id + "",
              variant_id: item.variant ? item.variant.id + "" : undefined,
              quantity: item.quantity,
            })),
          },
        });
        removeFromLocalStorage(localStorageKeys.draftOrder);
        // GA4 purchase: only the goods after discounts and bonuses, delivery
        // separately, and nothing about the customer
        const purchase: PurchaseData = {
          value: Math.max(
            0,
            Math.round(
              (cartTotal - promotionDiscountUAH) * 100 - bonusesToUse
            ) / 100
          ),
          shipping: deliveryFee > 0 ? deliveryFee : undefined,
          items: cart.items.map((item) => ({
            item_id: item.product.id + "",
            item_name: item.product.name,
            price:
              (getNewProductPrice(item.product, item.variant)?.price ?? 0) /
              100,
            quantity: item.quantity,
          })),
        };
        if (bonusesToUse > 0) {
          queryClient.invalidateQueries({ queryKey: ["userBonus"] });
          queryClient.invalidateQueries({ queryKey: ["clientBonus"] });
        }
        if (res.data?.form) {
          // prepaid: the order counts once WayForPay reports it paid (OrderStatusPage)
          savePendingPurchase(purchase);
          wayforpayFormContainer.current.innerHTML = res.data.form;
          //   onRedirectToThankYouPage();
          wayforpayFormContainer.current.querySelector("form").submit();
        } else {
          const order_id = res.data?.poster_order?.incoming_order_id;
          trackPurchase(order_id, purchase);

          navigate(
            ROUTES.THANKYOU.buildPath(
              {},
              {
                order_id: !!order_id ? `${order_id}` : "",
                wait_time: currentWaitTime,
              }
            )
          );
          onRedirectToThankYouPage();
        }
      } catch (e) {
        if (!axios.isAxiosError(e)) {
          return;
        }
        const { data } = (e as AxiosError<ErrorResponse | string>).response;

        // the bonuses endpoint can respond with a bare string body instead of { message, errors }
        if (typeof data === "string") {
          setBonusError(data);
          return;
        }

        const errors = data?.errors;
        const message = data?.message ?? "";
        let handled = false;

        if (errors?.bonusesToUse) {
          setBonusError(errors.bonusesToUse[0]);
          handled = true;
        }

        if (errors?.promotion_unavailable) {
          // e.g. the promotion's time window closed: reload so the gift
          // disappears from the cart, then the client can place the order again
          queryClient.invalidateQueries(posterPromotionsQuery.queryKey);
        }

        if (errors?.out_of_stock) {
          // someone may have bought the last items meanwhile: refresh the limits
          queryClient.invalidateQueries(checkoutFormQuery.queryKey);
          queryClient.invalidateQueries({ queryKey: ["addresses"] });
        }

        if (!errors) {
          setOrderError(message);
          return;
        }

        // the form has a single name field, so surname errors are shown there too
        const nameError = errors.firstname?.[0] ?? errors.lastname?.[0];
        if (nameError) {
          formik.setFieldError(FormNames.Name, nameError);
          fieldsRef.current.name?.scrollIntoView({
            behavior: "smooth",
          });
          handled = true;
        }

        if (message.includes("phone")) {
          formik.setFieldError(FormNames.Phone, "Недійсний номер телефону");
          handled = true;
        }

        if (message.includes("адрес")) {
          handled = true;
          formik.setFieldError(
            FormNames.Street,
            "Обраний заклад або адрес доставки тимчасово недоступні"
          );
          formik.setFieldError(
            FormNames.SpotId,
            "Обраний заклад або адрес доставки тимчасово недоступні"
          );
          fieldsRef.current.street?.scrollIntoView({
            behavior: "smooth",
          });
        }

        if (!handled) {
          const firstError = Object.values(errors).find(
            (list) => Array.isArray(list) && list.length > 0
          )?.[0];
          setOrderError(firstError ?? message);
        }
      }
    };

    const [validationSchema, setValidationSchema] = useState<
      | typeof TakeAwaySchema
      | typeof CourierSchema
      | typeof CourierSchemaHighRiseBuilding
    >(getValidationSchema(initialValues));

    const formik = useFormik<typeof initialValues>({
      initialValues,
      validateOnBlur: true,
      validateOnChange: true,
      validationSchema,
      onSubmit: handleSubmit,
    });

    useEffect(() => {
      if (!isCallCenterAdmin) {
        return;
      }
      const phone = formik.values[FormNames.Phone] ?? "";
      setClientPhone(
        isValidUkrainianPhone(phone) ? unformat(phone, phoneMaskOptions) : ""
      );
    }, [formik.values[FormNames.Phone], isCallCenterAdmin]);

    // a submit error (e.g. "доступно лише N шт.") is stale once the order is edited
    useEffect(() => {
      setOrderError("");
    }, [
      cart,
      formik.values[FormNames.ShippingMethodCode],
      formik.values[FormNames.SpotId],
      formik.values[FormNames.Street],
    ]);

    useEffect(
      () => {
        if (formik.isSubmitting) {
          return;
        }
        const scrollToError = first(
          Object.keys(formik.errors).sort(
            (a, b) => fieldSortOrderMap[a] - fieldSortOrderMap[b]
          )
        );
        if (scrollToError) {
          fieldsRef.current[scrollToError]?.scrollIntoView({
            behavior: "smooth",
          });
        }
      },
      // formik.errors is omitted in dependency array on purpose
      // we don't want to scroll to a field with an error everytime formik.errors changes
      // we do want to scroll only when the form is submitted
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [formik.isSubmitting, fieldsRef]
    );

    const handleChange = (e: ChangeEvent<any>) => {
      setToLocalStorage(localStorageKeys.draftOrder, {
        ...formik.values,
        [e.currentTarget.name]: e.currentTarget.value,
      });
      formik.handleChange(e);
    };

    const setFieldValue = (name: string, value: any) => {
      setToLocalStorage(localStorageKeys.draftOrder, {
        ...formik.values,
        ...initialValues,
        [name]: value,
      });
      formik.setFieldValue(name, value);
    };
    // Same rules as the order's discount (order type, days, time window) but
    // regardless of the cart, so the tab advertises it before anything is added.
    const discountBadge = (code: string): string | undefined => {
      const orderType: OrderType | undefined =
        code === ShippingMethodCodeEnum.Takeaway
          ? "takeaway"
          : code === ShippingMethodCodeEnum.Courier
          ? "courier"
          : undefined;
      if (!orderType) {
        return undefined;
      }
      const discount = getAvailableDiscount(posterPromotions, {
        time: kyivNow,
        orderType,
      });
      return discount ? `−${discount.percent}%` : undefined;
    };
    const shippingMethodOptions = (shippingMethods || []).map((item) => ({
      value: item.code,
      // todo: don't use dynamic translation keys
      label: t("shippingMethods." + item.code, item.name),
      // "−10%" on the tab whose orders get a discount promotion right now
      badge: discountBadge(item.code),
    }));

    const paymentMethodOptions = (paymentMethods || []).map((item) => ({
      value: item.code,
      // todo: refactor dynamic translations
      label: t("paymentMethods." + item.code, item.name),
    }));

    const openLoginModal = () => {
      showModal(ModalIDEnum.AuthModal, {
        redirect_to: location.pathname,
      });
    };

    const handleShippingMethodChange = (e: ChangeEvent<HTMLInputElement>) => {
      handleChange(e);
      formik.setErrors({});
      formik.setTouched({});

      setValidationSchema(
        getValidationSchema({
          ...formik.values,
          [e.currentTarget.name]: e.currentTarget.value,
        })
      );
    };

    const handleHouseTypeChange = (e: ChangeEvent<HTMLInputElement>) => {
      handleChange(e);
      formik.setErrors({});
      formik.setTouched({});
      setValidationSchema(
        getValidationSchema({
          ...formik.values,
          [e.currentTarget.name]: e.currentTarget.value,
        })
      );
    };

    const isTakeawayShipmentMethod =
      formik.values.shipping_method_code === ShippingMethodCodeEnum.Takeaway;

    const isCourierShipmentMethod =
      formik.values.shipping_method_code === ShippingMethodCodeEnum.Courier;

    const isCashPaymentMethod =
      formik.values.payment_method_code === PaymentMethodCodeEnum.Cash;

    const isOnlinePaymentMethod =
      formik.values.payment_method_code === PaymentMethodCodeEnum.Wayforpay;

    let filteredPaymentMethods = paymentMethodOptions;

    if (isTakeawayShipmentMethod) {
      filteredPaymentMethods = paymentMethodOptions.filter(
        (option) => option.value !== "wayforpay"
      );
    }

    const onlinePaymentClosed = isClosed({
      start: appConfig.onlinePaymentHours[0],
      end: appConfig.onlinePaymentHours[1],
    });

    if (onlinePaymentClosed) {
      filteredPaymentMethods = paymentMethodOptions.filter(
        (option) => option.value !== "wayforpay"
      );
    }
    useEffect(() => {
      if (
        !filteredPaymentMethods.find(
          (el) => el.value === formik.values.payment_method_code
        ) &&
        formik.values.payment_method_code !== PaymentMethodCodeEnum.Cash
      ) {
        formik.setFieldValue(
          FormNames.PaymentMethodCode,
          PaymentMethodCodeEnum.Cash
        );
      }
    }, [
      isTakeawayShipmentMethod,
      isOnlinePaymentMethod,
      onlinePaymentClosed,
      formik.values.payment_method_code,
    ]);
    const houseTypes = [
      {
        value: HouseType.PrivateHouse,
        label: t("checkout.form.privateHouse"),
      },
      {
        value: HouseType.HighRiseBuilding,
        label: t("checkout.form.highRiseBuilding"),
      },
    ];
    const addressesMemo = useMemo(() => {
      if (!addresses?.addresses) return [];
      return addresses.addresses.map((el) => ({
        id: el.id,
        name: `${el.name_ua}, ${el.suburb_ua}`,
        searchText:
          el.name_ua == el.name_ru
            ? `${el.name_ua} ${el.suburb_ua}`
            : `${el.name_ua} ${el.name_ru} ${el.suburb_ua}`,
        spotName: el.spot_name,
        min_amount: el.min_amount,
        delivery_price: el.delivery_price,
        min: el.min,
        unavailable_categories: el.unavailable_categories,
        unavailable_products: el.unavailable_products,
        recommended_products: el.recommended_products,
        wait_minutes: el.wait_minutes_delivery,
        limited_products: el.limited_products ?? [],
      }));
    }, [addresses?.addresses]);
    const setFieldRef =
      (name: keyof FormValues) => (node: HTMLElement | null) =>
        (fieldsRef.current[name] = node);
    const style80 = useMemo(() => ({ width: "80%" }), []);
    const setFieldValueCallback = useCallback((value) => {
      setFieldValue(FormNames.Street, value);
    }, []);

    let selectedAddress = addressesMemo.find(
      (el) => el.id === formik.values[FormNames.Street]
    );
    useEffect(() => {
      if (!addresses?.addresses || !selectedAddress?.name) return;

      const houseNumber = formik.values[FormNames.House];
      if (!houseNumber) return;

      const matchingAddresses = addresses.addresses.filter(
        (addr) => `${addr.name_ua}, ${addr.suburb_ua}` === selectedAddress.name
      );
      if (matchingAddresses.length === 0) return;

      const matchedAddress = matchingAddresses?.find((addr) =>
        addr.buildings?.some(
          (b) => b.toLowerCase().trim() === houseNumber.toLowerCase().trim()
        )
      );

      const defaultAddress =
        matchingAddresses?.find((addr) => addr.buildings.length === 0) ??
        matchingAddresses[0];
      if (matchedAddress) {
        setFieldValue(FormNames.Street, matchedAddress.id);
      } else {
        setFieldValue(FormNames.Street, defaultAddress.id);
      }
    }, [selectedAddress, formik.values[FormNames.House], addresses]);

    let deliveryFee = 0;
    let cartTotal = Number(cart?.total.replace("грн.", ""));
    let total = cartTotal;
    if (isCourierShipmentMethod && cartTotal < selectedAddress?.min_amount) {
      deliveryFee = selectedAddress?.delivery_price;
      total += deliveryFee;
    }

    // Poster promotions for this kind of order: the gifts and the discount shown
    // are sent with the order, and it is refused if one of them no longer applies.
    const orderType: OrderType | undefined = isTakeawayShipmentMethod
      ? "takeaway"
      : isCourierShipmentMethod
      ? "courier"
      : undefined;
    // Points can pay for the order (after the discount) but a courier order is
    // always paid at least the area's minimum (with a minimum of 200 an order of
    // 205 takes 5 points), and — when it got free delivery — at least the free
    // delivery threshold, or the register charges delivery. Whole hryvnias, like
    // the backend.
    const minOrderKop = Math.round((Number(selectedAddress?.min) || 0) * 100);
    const freeDeliveryFromKop = Math.round(
      (Number(selectedAddress?.min_amount) || 0) * 100
    );
    const minPaymentKop = isCourierShipmentMethod
      ? Math.max(
          minOrderKop,
          freeDeliveryFromKop > 0 &&
            Math.round(cartTotal * 100) >= freeDeliveryFromKop
            ? freeDeliveryFromKop
            : 0
        )
      : 0;
    // A courier order spends points only once it reaches free delivery, as the
    // backend enforces: how much is still missing, 0 when it may.
    const missingForBonusesKop =
      isCourierShipmentMethod &&
      freeDeliveryFromKop > 0 &&
      Math.round(cartTotal * 100) < freeDeliveryFromKop
        ? freeDeliveryFromKop - Math.round(cartTotal * 100)
        : 0;

    // A gift, a discount and bonus points do not combine. What this order could
    // take, each on its own: the client picks one when there is more than one
    // (sent as promotion_choice). The gift is preselected, then the discount, as
    // that is what the backend gives without a choice.
    const baseOptions = { time: kyivNow, orderType };
    const availableGifts = getCartGifts(
      cart?.items,
      posterPromotions,
      baseOptions
    );
    const availableDiscount = getCartDiscount(cart?.items, posterPromotions, {
      ...baseOptions,
      prefer: "discount",
    });
    // what points could pay if the order took no promotion
    const bonusLimitWithoutPromotionUAH = missingForBonusesKop
      ? 0
      : Math.min(
          usableBonusesUAH,
          Math.max(
            0,
            Math.floor((Math.round(cartTotal * 100) - minPaymentKop) / 100)
          )
        );
    const promotionChoices: PromotionPreference[] = [
      ...(availableGifts.length ? (["gift"] as const) : []),
      ...(availableDiscount ? (["discount"] as const) : []),
      ...((availableGifts.length || availableDiscount) &&
      showBonuses &&
      bonusLimitWithoutPromotionUAH > 0
        ? (["none"] as const)
        : []),
    ];
    const canChoosePromotion = promotionChoices.length > 1;
    const promotionPreference: PromotionPreference | undefined =
      canChoosePromotion
        ? promotionChoices.includes(promotionChoice)
          ? promotionChoice
          : promotionChoices[0]
        : undefined;
    const promotionOptions = {
      time: kyivNow,
      orderType,
      prefer: promotionPreference,
    };
    const promotionDiscount = getCartDiscount(
      cart?.items,
      posterPromotions,
      promotionOptions
    );
    const promotionDiscountUAH = (promotionDiscount?.amount ?? 0) / 100;
    const promotionGifts = getCartGifts(
      cart?.items,
      posterPromotions,
      promotionOptions
    );
    const expectedPromotions = [
      ...promotionGifts.map((gift) => gift.promotion.id),
      ...(promotionDiscount ? [promotionDiscount.promotion.id] : []),
    ];
    // the promotion this order gets (a gift or a discount, never both)
    const appliedPromotionName = (
      promotionDiscount?.promotion.name ??
      promotionGifts[0]?.promotion.name ??
      ""
    ).trim();
    useEffect(() => {
      onOrderTypeChange?.(orderType);
    }, [orderType]);
    useEffect(() => {
      onPromotionPreferenceChange?.(promotionPreference);
    }, [promotionPreference]);

    const payableKop =
      Math.round(cartTotal * 100) - (promotionDiscount?.amount ?? 0);
    // Points do not combine with any promotion — a discount (10% off takeaway)
    // or a gift (2+1 pizza) — as the backend enforces; a limit of 0 also clears
    // any amount entered.
    const bonusLimitUAH =
      appliedPromotionName || missingForBonusesKop
        ? 0
        : Math.min(
            usableBonusesUAH,
            Math.max(0, Math.floor((payableKop - minPaymentKop) / 100))
          );
    bonusLimitRef.current = bonusLimitUAH;
    const bonusesUsable = showBonuses && bonusLimitUAH > 0;

    useEffect(() => {
      if (bonusLimitUAH <= 0) {
        setUseBonuses(false);
        setBonusAmount("");
        return;
      }
      // clamp a previously entered amount if the cap shrinks (e.g. cart changed)
      setBonusAmount((prev) => {
        if (prev === "") {
          return prev;
        }
        return Math.min(+prev, bonusLimitUAH) + "";
      });
    }, [bonusLimitUAH]);

    // The points were chosen but the order can't take them any more (e.g.
    // delivery below the free delivery threshold): forget the choice, or on
    // switching back the client would get neither the promotion nor the points.
    const bonusesOffered = promotionChoices.includes("none");
    useEffect(() => {
      if (promotionChoice === "none" && !bonusesOffered) {
        setPromotionChoice("gift");
      }
    }, [promotionChoice, bonusesOffered]);

    const bonusDiscount =
      bonusesUsable && useBonuses ? Number(bonusAmount) || 0 : 0;
    const totalToPay = Math.max(
      0,
      Math.round((total - promotionDiscountUAH - bonusDiscount) * 100) / 100
    );
    const unavailableItems = Array.from(
      new Set(
        (cart?.items ?? [])
          .filter(
            (item) =>
              unavailableProducts.includes(item.product.id) ||
              item.product.categories.some((cat) =>
                unavailableCategories.includes(cat.id)
              )
          )
          .map((item) => item.product.name)
      )
    );

    // courier orders are fulfilled by the address's spot, takeaway by the selected spot
    const limitedProducts =
      (isTakeawayShipmentMethod
        ? spotsRes?.find((el) => el.id === formik.values.spot_id)
            ?.limited_products
        : selectedAddress?.limited_products) ?? [];
    // the limit is per product, so quantities of all variants are summed
    const cartQuantityByProduct = new Map<
      number,
      { name: string; qty: number }
    >();
    (cart?.items ?? []).forEach((item) => {
      const entry = cartQuantityByProduct.get(item.product.id);
      cartQuantityByProduct.set(item.product.id, {
        name: item.product.name,
        qty: (entry?.qty ?? 0) + item.quantity,
      });
    });
    const limitedItems = limitedProducts
      .map((limit) => {
        const entry = cartQuantityByProduct.get(limit.product_id);
        // amount 0 is already reported via unavailable_products
        if (!entry || limit.amount <= 0 || entry.qty <= limit.amount) {
          return null;
        }
        return { name: entry.name, ordered: entry.qty, amount: limit.amount };
      })
      .filter(
        (item): item is { name: string; ordered: number; amount: number } =>
          !!item
      );

    const hasCartIssues =
      unavailableItems.length > 0 || limitedItems.length > 0;

    const {
      phoneConfirmed,
      smsSent,
      smsCode,
      setSmsCode,
      smsVerified,
      error,
      setError,
      sendSms,
      verifySms,
      sendSmsLoading,
      verifySmsLoading,
      isPhoneStatusLoading,
      smsCooldown,
      isCheckCodeButtonDisabled,
    } = useSmsVerification({
      phone: formik.values[FormNames.Phone] ?? "",
      city_slug: city?.slug,
    });

    let currentSpot = spotsRes?.find((el) => el.id === formik.values.spot_id);
    const fulfillingSpot = isTakeawayShipmentMethod
      ? currentSpot
      : spotsRes?.find((el) => el.name === selectedAddress?.spotName);
    const needsExtraWait =
      !!fulfillingSpot?.extra_wait_enabled &&
      (cart?.items || []).some((item) =>
        item.product.categories.some((category) =>
          (fulfillingSpot.extra_wait_categories || []).includes(category.id)
        )
      );
    const baseWaitTime = isTakeawayShipmentMethod
      ? currentSpot?.wait_minutes_spot
      : selectedAddress?.wait_minutes;
    let currentWaitTime =
      baseWaitTime && needsExtraWait
        ? baseWaitTime + (fulfillingSpot.extra_wait_minutes || 0)
        : baseWaitTime;

    useEffect(() => {
      if (loading) return;
      const { spot_id, shipping_method_code, street } = formik.values;
      if (shipping_method_code === ShippingMethodCodeEnum.Takeaway) {
        const spot = currentSpot;
        setUnavailableCategories(
          spot?.unavailable_categories?.map((el) => el.id) ?? []
        );
        setUnavailableProducts(spot?.unavailable_products ?? []);
        setRecommendedProducts(spot?.recommended_products ?? []);
      } else {
        const address = selectedAddress;
        setUnavailableCategories(address?.unavailable_categories ?? []);
        setUnavailableProducts(address?.unavailable_products ?? []);
        const all = spotsRes.map((el) => el.recommended_products).flat();
        const seen = new Set();
        const filtered = all.filter((el) => {
          if (seen.has(el.id)) return false;
          seen.add(el.id);
          return address?.recommended_products.includes(el.id);
        });
        setRecommendedProducts(filtered ?? []);
      }
    }, [
      loading,
      formik.values[FormNames.SpotId],
      formik.values[FormNames.ShippingMethodCode],
      formik.values[FormNames.Street],
      spotsRes,
      selectedAddress,
      setUnavailableCategories,
      setUnavailableProducts,
    ]);

    const formatMinutes = useCallback((minutes: number) => {
      const hours = Math.floor(minutes / 60);
      const mins = minutes % 60;

      let result = "";
      if (hours === 1) {
        result += `${hours} ${t("checkout.hour")}`;
      } else if (hours > 1) {
        result += `${hours} ${t("checkout.hours")}`;
      }

      if (mins > 0) {
        if (hours > 0) result += " ";
        result += `${mins} ${t("checkout.minutes")}`;
      }
      return result;
    }, []);

    useEffect(() => {
      if (loading) return;

      const draftOrder = getFromLocalStorage(localStorageKeys.draftOrder);

      if (draftOrder && Object.keys(draftOrder).length > 0) {
        return;
      }

      if (user?.is_call_center_admin) {
        return;
      }

      const userValues: Partial<FormValues> = {
        name: user ? getUserFullName(user) : "",
        apartment: user?.apartment ?? "",
        entrance: user?.entrance ?? "",
        floor: user?.floor ?? "",
        // Not the saved house_type: orders used to go out as a private house
        // with a flat filled in, so a saved flat is the better sign.
        house_type: user?.apartment
          ? HouseType.HighRiseBuilding
          : HouseType.PrivateHouse,
        house: user?.house ?? "",
        street: user?.street ? Number(user.street) : "",
      };

      if (user?.phone?.startsWith("+38")) {
        userValues.phone = format(user.phone.slice(3), phoneMaskOptions);
      }
      setToLocalStorage(localStorageKeys.draftOrder, {
        ...formik.values,
        ...userValues,
      });
      formik.setValues({
        ...formik.values,
        ...userValues,
      });
      setValidationSchema(
        getValidationSchema({ ...formik.values, ...userValues })
      );
    }, [loading, user]);

    return (
      <S.Container>
        {!user && (
          <FlexBox style={{ marginBottom: "20px" }}>
            <Trans
              showSkeleton={loading}
              i18nKey={"checkout.alreadyHaveAccount"}
            />
            <S.Login onClick={openLoginModal}>
              <Trans i18nKey={"common.login"} showSkeleton={loading} />
            </S.Login>
          </FlexBox>
        )}
        <S.Form onSubmit={formik.handleSubmit}>
          <SegmentedControl
            showSkeleton={loading}
            name={FormNames.ShippingMethodCode}
            // "Забрати самостійно −10%" next to "Доставка кур’єром" on one line
            compact
            items={shippingMethodOptions}
            value={formik.values[FormNames.ShippingMethodCode]}
            onChange={handleShippingMethodChange}
            ref={setFieldRef(FormNames.ShippingMethodCode)}
          />
          <S.Control>
            {isTakeawayShipmentMethod && spots.length !== 1 ? (
              <Dropdown
                showSkeleton={loading}
                placeholder={t("checkout.form.spot.placeholder")}
                options={spots}
                width={"350px"}
                value={formik.values[FormNames.SpotId]}
                ref={setFieldRef(FormNames.SpotId)}
                onChange={(value) => {
                  setFieldValue(FormNames.SpotId, value);
                }}
                error={
                  formik.touched[FormNames.SpotId] &&
                  formik.errors[FormNames.SpotId]
                }
              />
            ) : (
              districts.length !== 1 &&
              !addressAutocomplete && (
                <Dropdown
                  showSkeleton={loading}
                  placeholder={t("checkout.form.district.placeholder")}
                  options={districts}
                  width={"350px"}
                  value={formik.values[FormNames.DistrictId]}
                  ref={setFieldRef(FormNames.DistrictId)}
                  onChange={(value) => {
                    setFieldValue(FormNames.DistrictId, value);
                  }}
                  error={
                    formik.touched[FormNames.DistrictId] &&
                    formik.errors[FormNames.DistrictId]
                  }
                />
              )
            )}
          </S.Control>
          {isCourierShipmentMethod && (
            <>
              <S.Control>
                <SegmentedControl
                  showSkeleton={loading}
                  name={FormNames.HouseType}
                  items={houseTypes}
                  value={formik.values[FormNames.HouseType]}
                  onChange={handleHouseTypeChange}
                  ref={setFieldRef(FormNames.HouseType)}
                />
              </S.Control>

              <S.Control ref={setFieldRef(FormNames.Street)}>
                <FlexBox
                  style={{
                    gap: 10,
                  }}
                >
                  {addressAutocomplete ? (
                    <Autocomplete
                      style={style80}
                      //   name={FormNames.Street}
                      placeholder={t("checkout.form.street.placeholder")}
                      noResultsText={t("checkout.form.street.noResults")}
                      typeMoreText={t("checkout.form.street.typeMore")}
                      loading={loading || isAddressLoading}
                      value={formik.values[FormNames.Street]}
                      onChange={setFieldValueCallback}
                      error={
                        formik.touched[FormNames.Street] &&
                        formik.errors["street"]
                      }
                      duplicates={false}
                      data={addressesMemo ?? null}
                    />
                  ) : (
                    <Input
                      style={{ width: "80%" }}
                      loading={loading}
                      name={FormNames.Street}
                      placeholder={t("checkout.form.street.placeholder")}
                      onChange={handleChange}
                      onBlur={formik.handleBlur}
                      value={formik.values[FormNames.Street]}
                      error={
                        formik.touched[FormNames.Street] &&
                        formik.errors[FormNames.Street]
                      }
                      ref={setFieldRef(FormNames.Street)}
                    />
                  )}

                  <Input
                    style={{ width: "20%" }}
                    loading={loading}
                    name={FormNames.House}
                    placeholder={t("checkout.form.house.placeholder")}
                    onChange={(e: ChangeEvent<HTMLInputElement>) => {
                      // no spaces, dots, commas or capitals: "12а", "5/2", not "12 А."
                      const house = e.currentTarget.value
                        .replace(/[\s.,]/g, "")
                        .toLowerCase();
                      setToLocalStorage(localStorageKeys.draftOrder, {
                        ...formik.values,
                        [FormNames.House]: house,
                      });
                      formik.setFieldValue(FormNames.House, house);
                    }}
                    onBlur={formik.handleBlur}
                    value={formik.values[FormNames.House]}
                    error={
                      formik.touched[FormNames.House] &&
                      formik.errors[FormNames.House]
                    }
                    ref={setFieldRef(FormNames.House)}
                  />
                </FlexBox>
                {addressAutocomplete && !(loading || isAddressLoading) && (
                  <S.Container>
                    {cartTotal < selectedAddress?.min && (
                      <>
                        <br />
                        <b>
                          {`Доставка кур'єром доступна для замовлень на суму від ${selectedAddress?.min} грн`}
                        </b>
                        <br />
                      </>
                    )}

                    {!!selectedAddress?.min_amount && deliveryFee !== 0 && (
                      <>
                        <br />
                        {`Безкоштовна доставка для замовлень на суму від
                        ${selectedAddress?.min_amount} грн`}
                      </>
                    )}
                  </S.Container>
                )}
              </S.Control>
              {formik.values.house_type === HouseType.HighRiseBuilding && (
                <S.Control>
                  <FlexBox
                    style={{
                      gap: 10,
                    }}
                  >
                    <Input
                      loading={loading}
                      name={FormNames.Apartment}
                      placeholder={t("checkout.form.apartment.placeholder")}
                      onChange={handleChange}
                      onBlur={formik.handleBlur}
                      value={formik.values[FormNames.Apartment]}
                      error={
                        formik.touched[FormNames.Apartment] &&
                        formik.errors[FormNames.Apartment]
                      }
                      ref={setFieldRef(FormNames.Apartment)}
                    />
                    <Input
                      loading={loading}
                      name={FormNames.Entrance}
                      placeholder={t("checkout.form.entrance.placeholder")}
                      onChange={handleChange}
                      onBlur={formik.handleBlur}
                      value={formik.values[FormNames.Entrance]}
                      error={
                        formik.touched[FormNames.Entrance] &&
                        formik.errors[FormNames.Entrance]
                      }
                      ref={setFieldRef(FormNames.Entrance)}
                    />
                    <Input
                      loading={loading}
                      name={FormNames.Floor}
                      placeholder={t("checkout.form.floor.placeholder")}
                      onChange={handleChange}
                      onBlur={formik.handleBlur}
                      value={formik.values[FormNames.Floor]}
                      error={
                        formik.touched[FormNames.Floor] &&
                        formik.errors[FormNames.Floor]
                      }
                      ref={setFieldRef(FormNames.Floor)}
                    />
                  </FlexBox>
                </S.Control>
              )}
            </>
          )}
          <S.Control>
            <Input
              loading={loading}
              name={FormNames.Name}
              placeholder={t("common.first_name")}
              onChange={handleChange}
              onBlur={formik.handleBlur}
              value={formik.values[FormNames.Name]}
              error={
                formik.touched[FormNames.Name] && formik.errors[FormNames.Name]
              }
              ref={setFieldRef(FormNames.Name)}
            />
          </S.Control>
          <S.Control>
            <Input
              loading={loading}
              name={FormNames.Phone}
              required={true}
              placeholder={t("common.phone")}
              onChange={handleChange}
              onBlur={formik.handleBlur}
              value={formik.values[FormNames.Phone]}
              error={
                formik.touched[FormNames.Phone] &&
                formik.errors[FormNames.Phone]
              }
              ref={composeRefs(phoneInputRef, setFieldRef(FormNames.Phone))}
            />
          </S.Control>
          <S.Control>
            <SkeletonWrap loading={loading}>
              <Checkbox
                name={FormNames.NoCutlery}
                checked={formik.values[FormNames.NoCutlery]}
                onChange={(e) => {
                  setFieldValue(FormNames.NoCutlery, e.target.checked);
                }}
              >
                {t("checkout.form.no_cutlery")}
              </Checkbox>
            </SkeletonWrap>
          </S.Control>
          {!formik.values[FormNames.NoCutlery] && (
            <>
              <S.Control>
                <Input
                  loading={loading}
                  name={FormNames.Sticks}
                  type={"number"}
                  min={"0"}
                  placeholder={t("checkout.form.persons")}
                  onChange={handleChange}
                  onBlur={formik.handleBlur}
                  value={formik.values[FormNames.Sticks]}
                  ref={setFieldRef(FormNames.Sticks)}
                />
              </S.Control>
              <S.Control>
                <Input
                  loading={loading}
                  name={FormNames.TrainingSticks}
                  type={"number"}
                  min={"0"}
                  placeholder={t("checkout.form.training_sticks")}
                  onChange={handleChange}
                  onBlur={formik.handleBlur}
                  value={formik.values[FormNames.TrainingSticks]}
                  ref={setFieldRef(FormNames.TrainingSticks)}
                />
              </S.Control>
            </>
          )}
          <S.Control>
            <Input
              loading={loading}
              name={FormNames.Comment}
              placeholder={t("checkout.form.comment")}
              onChange={handleChange}
              onBlur={formik.handleBlur}
              value={formik.values[FormNames.Comment]}
              ref={setFieldRef(FormNames.Comment)}
            />
          </S.Control>
          <S.Control>
            <SegmentedControl
              showSkeleton={loading}
              name={FormNames.PaymentMethodCode}
              items={filteredPaymentMethods}
              onChange={handleChange}
              value={formik.values[FormNames.PaymentMethodCode]}
              ref={setFieldRef(FormNames.PaymentMethodCode)}
            />
          </S.Control>
          {isCashPaymentMethod && (
            <S.Control>
              <Input
                loading={loading}
                name={FormNames.Change}
                placeholder={t("checkout.form.change")}
                onChange={handleChange}
                onBlur={formik.handleBlur}
                value={formik.values[FormNames.Change]}
                ref={setFieldRef(FormNames.Change)}
              />
            </S.Control>
          )}
          {isOnlinePaymentMethod && (
            <>
              <S.Control>
                <SkeletonWrap loading={loading}>
                  <Checkbox
                    name={FormNames.DontCall}
                    checked={formik.values[FormNames.DontCall]}
                    onChange={(e) => {
                      setFieldValue(FormNames.DontCall, e.target.checked);
                    }}
                  >
                    {t("checkout.form.dont_call")}
                  </Checkbox>
                </SkeletonWrap>
              </S.Control>
              {isOnlinePaymentMethod && (
                <SkeletonWrap loading={loading}>
                  {phoneConfirmed ? (
                    <p style={{ marginTop: "10px" }}>
                      <b>{t("phone.confirmed")}</b>
                    </p>
                  ) : (
                    <>
                      <p style={{ marginTop: "10px" }}>
                        {t("phone.confirm_first")}
                      </p>

                      <Input
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        style={{ marginTop: "10px" }}
                        loading={loading}
                        placeholder={t("phone.enter_code")}
                        onChange={(e) => {
                          setSmsError("");
                          setError("");
                          setSmsCode(e.currentTarget.value);
                        }}
                        onBlur={formik.handleBlur}
                        value={smsCode}
                        error={smsError || error}
                      />

                      <FlexBox
                        style={{ marginTop: "10px" }}
                        justifyContent="space-around"
                      >
                        <Button
                          type="button"
                          style={{ width: "45%" }}
                          loading={sendSmsLoading}
                          disabled={smsCooldown > 0}
                          onClick={async () => {
                            await formik.validateForm();
                            formik.setFieldTouched(FormNames.Phone, true, true);
                            if (!formik.errors[FormNames.Phone]) {
                              sendSms();
                            }
                          }}
                        >
                          {smsCooldown > 0
                            ? `${t("phone.code_sent")} (${smsCooldown})`
                            : t("phone.send_code")}
                        </Button>
                        <Button
                          type="button"
                          style={{ width: "45%" }}
                          loading={verifySmsLoading}
                          disabled={
                            verifySmsLoading || isCheckCodeButtonDisabled
                          }
                          onClick={verifySms}
                        >
                          {t("phone.confirm_code")}
                        </Button>
                      </FlexBox>

                      {/* {error && (
                        <p style={{ color: "red", marginTop: "5px" }}>
                          {error}
                        </p>
                      )} */}
                    </>
                  )}
                </SkeletonWrap>
              )}
            </>
          )}
          <div
            style={{
              marginTop: 20,
            }}
          >
            <CheckoutRecommended
              loading={loading}
              products={recommendedProducts}
              cart={cart}
              unavailableCategories={unavailableCategories}
              unavailableProducts={unavailableProducts}
            />
          </div>
          {isCallCenterAdmin && (
            <S.CallCenterSection>
              <S.CallCenterSectionTitle>
                {t("checkout.form.call_center.title")}
              </S.CallCenterSectionTitle>
              {!!clientBonus?.found && (
                <p style={{ marginTop: 15 }}>
                  {t("checkout.form.client_bonus_balance", {
                    amount: Math.floor(clientBonus.balance / 100),
                  })}
                </p>
              )}
              <S.Control>
                <SkeletonWrap loading={loading}>
                  <Checkbox
                    name={"call_center_order"}
                    checked={markAsCallCenterOrder}
                    onChange={(e) => setMarkAsCallCenterOrder(e.target.checked)}
                  >
                    {t("checkout.form.call_center.mark_comment")}
                  </Checkbox>
                </SkeletonWrap>
              </S.Control>
              <S.Control>
                <Input
                  loading={loading}
                  type={"date"}
                  label={t("checkout.form.delivery_time")}
                  min={earliestDeliverySlot.slice(0, 10)}
                  value={deliveryDate}
                  onChange={(e) => {
                    const date = e.currentTarget.value;
                    setDeliveryDate(date);
                    if (!date) {
                      setDeliveryHour("");
                      setDeliveryMinute("");
                    } else {
                      resetDeliveryTimeIfPast(
                        date,
                        deliveryHour,
                        deliveryMinute
                      );
                    }
                  }}
                  style={{ colorScheme: "dark" }}
                />
                <FlexBox style={{ gap: 10, marginTop: 10 }}>
                  <Dropdown
                    showSkeleton={loading}
                    width={"154px"}
                    placeholder={t("checkout.form.delivery_hour")}
                    options={deliveryHourOptions}
                    value={deliveryHour || null}
                    onChange={(value) => {
                      const hour = value ? value + "" : "";
                      setDeliveryHour(hour);
                      resetDeliveryTimeIfPast(
                        deliveryDate,
                        hour,
                        deliveryMinute
                      );
                    }}
                  />
                  <Dropdown
                    showSkeleton={loading}
                    width={"154px"}
                    placeholder={t("checkout.form.delivery_minute")}
                    options={deliveryMinuteOptions}
                    value={deliveryMinute || null}
                    onChange={(value) =>
                      setDeliveryMinute(value ? value + "" : "")
                    }
                  />
                </FlexBox>
              </S.Control>
            </S.CallCenterSection>
          )}
          {canChoosePromotion && (
            <div style={{ marginTop: 20 }}>
              <div style={{ fontSize: 13, opacity: 0.8, marginBottom: 6 }}>
                {t(
                  promotionChoices.includes("none")
                    ? "checkout.promotion_choice_with_bonuses"
                    : "checkout.promotion_choice"
                )}
              </div>
              <SegmentedControl
                name="promotion_choice"
                items={promotionChoices.map((choice) => ({
                  value: choice,
                  label:
                    choice === "gift"
                      ? t("checkout.promotion_choice_gift", {
                          gift: availableGifts
                            .map((gift) => gift.gift.name)
                            .join(", "),
                        })
                      : choice === "discount"
                      ? t("checkout.promotion_choice_discount", {
                          percent: availableDiscount?.percent,
                        })
                      : t("checkout.promotion_choice_bonuses", {
                          amount: bonusLimitWithoutPromotionUAH,
                        }),
                }))}
                value={promotionPreference ?? null}
                onChange={(e) => {
                  const choice = promotionChoices.find(
                    (c) => c === e.currentTarget.value
                  );
                  if (!choice || choice === promotionPreference) {
                    return;
                  }
                  setPromotionChoice(choice);
                  // Choosing the points gives up the promotion, so spend them
                  // right away, as many as the order takes. Another choice
                  // drops the limit to 0, which switches them off.
                  if (choice === "none") {
                    setUseBonuses(true);
                    setBonusAmount(bonusLimitWithoutPromotionUAH + "");
                    setBonusError("");
                  }
                }}
              />
            </div>
          )}
          {showBonuses && missingForBonusesKop > 0 && (
            <div
              style={{
                marginTop: 20,
              }}
            >
              <S.Control>
                {t("checkout.form.bonus_free_delivery", {
                  min: freeDeliveryFromKop / 100,
                  missing: Math.ceil(missingForBonusesKop / 100),
                })}
              </S.Control>
            </div>
          )}
          {showBonuses &&
            !missingForBonusesKop &&
            appliedPromotionName &&
            !promotionChoices.includes("none") && (
              <div
                style={{
                  marginTop: 20,
                }}
              >
                <S.Control>
                  {t("checkout.form.bonus_with_promotion", {
                    name: appliedPromotionName,
                  })}
                </S.Control>
              </div>
            )}
          {showBonuses &&
            !bonusesUsable &&
            !appliedPromotionName &&
            !missingForBonusesKop &&
            minPaymentKop > 0 && (
              <div
                style={{
                  marginTop: 20,
                }}
              >
                <S.Control>
                  {t("checkout.form.bonus_min_payment", {
                    min: minPaymentKop / 100,
                  })}
                </S.Control>
              </div>
            )}
          {bonusesUsable && (
            <div
              style={{
                marginTop: 20,
              }}
            >
              <S.Control>
                <SkeletonWrap loading={loading}>
                  <Checkbox
                    name={"use_bonus"}
                    checked={useBonuses}
                    error={!useBonuses ? bonusError : undefined}
                    onChange={(e) => {
                      handleUseBonusesChange(e.target.checked);
                    }}
                  >
                    <span style={{ display: "flex", alignItems: "center" }}>
                      <span>
                        {t("checkout.form.use_bonus", {
                          amount: bonusLimitUAH,
                        })}
                      </span>
                      {renderBonusTooltip(bonusInfoIcon)}
                    </span>
                  </Checkbox>
                </SkeletonWrap>
              </S.Control>
              {useBonuses && (
                <S.Control>
                  <SkeletonWrap loading={loading}>
                    <BonusAmountInput
                      value={bonusAmount}
                      max={bonusLimitUAH}
                      suffix={t("checkout.form.bonus_suffix")}
                      maxLabel={t("checkout.form.bonus_max")}
                      error={bonusError}
                      onChange={handleBonusAmountChange}
                      onMax={() => setBonusAmount(bonusLimitUAH + "")}
                    />
                  </SkeletonWrap>
                  {isCourierShipmentMethod && minPaymentKop > 0 && (
                    <div style={{ fontSize: 13, opacity: 0.8, marginTop: 8 }}>
                      {t("checkout.bonus_min_payment_note", {
                        max: bonusLimitUAH,
                        min: formatUAH(minPaymentKop / 100),
                      })}
                    </div>
                  )}
                </S.Control>
              )}
            </div>
          )}
          {!!bonusUnavailableReason && (
            <div
              style={{
                marginTop: 20,
              }}
            >
              <S.Control>
                {renderBonusTooltip(
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      width: "fit-content",
                      cursor: "pointer",
                    }}
                  >
                    <div style={{ opacity: 0.4, pointerEvents: "none" }}>
                      <Checkbox
                        name={"use_bonus"}
                        checked={false}
                        onChange={() => {}}
                      >
                        {t("checkout.form.use_bonus_guest")}
                      </Checkbox>
                    </div>
                    {bonusInfoIcon}
                  </div>,
                  bonusUnavailableReason,
                  true
                )}
              </S.Control>
            </div>
          )}
          <div
            style={{
              marginTop: 20,
            }}
          >
            {hasCartIssues ? (
              <FlexBox flexDirection={"column"} style={{ gap: 15 }}>
                {unavailableItems.length > 0 && (
                  <S.IssueBox $variant={"danger"}>
                    <S.IssueTitle $variant={"danger"}>
                      {t("checkout.form.unavailable_item")}
                    </S.IssueTitle>
                    <S.IssueList>
                      {unavailableItems.map((name) => (
                        <li key={name}>{name}</li>
                      ))}
                    </S.IssueList>
                  </S.IssueBox>
                )}
                {limitedItems.length > 0 && (
                  <S.IssueBox $variant={"warning"}>
                    <S.IssueTitle $variant={"warning"}>
                      {t("checkout.form.limited_items")}
                    </S.IssueTitle>
                    <S.IssueList>
                      {limitedItems.map((item) => (
                        <li key={item.name}>
                          {t("checkout.form.limited_item", {
                            name: item.name,
                            amount: item.amount,
                            ordered: item.ordered,
                          })}
                        </li>
                      ))}
                    </S.IssueList>
                  </S.IssueBox>
                )}
              </FlexBox>
            ) : (
              <FlexBox flexDirection={"column"}>
                <SkeletonWrap
                  loading={
                    loading || (isCourierShipmentMethod && isAddressLoading)
                  }
                >
                  <FlexBox justifyContent={"space-between"}>
                    <Trans
                      showSkeleton={
                        loading || (isCourierShipmentMethod && isAddressLoading)
                      }
                      i18nKey={"checkout.order_price"}
                    />
                    <span>{cart?.total}</span>
                  </FlexBox>
                  {isCourierShipmentMethod && (
                    <>
                      <FlexBox justifyContent="space-between">
                        <Trans
                          showSkeleton={
                            loading ||
                            (isCourierShipmentMethod && isAddressLoading)
                          }
                          i18nKey="checkout.delivery_price"
                        />
                        <span>{deliveryFee} грн.</span>
                      </FlexBox>

                      {deliveryFee > 0 && (
                        <FlexBox justifyContent="space-between">
                          <Trans
                            showSkeleton={
                              loading ||
                              (isCourierShipmentMethod && isAddressLoading)
                            }
                            i18nKey="checkout.not_enough_for_free_delivery"
                          />
                          <span>
                            {selectedAddress?.min_amount - cartTotal} грн.
                          </span>
                        </FlexBox>
                      )}
                    </>
                  )}
                  {promotionDiscount && (
                    <FlexBox justifyContent="space-between">
                      <span>
                        {t("checkout.promotion_discount", {
                          name: promotionDiscount.promotion.name.trim(),
                          percent: promotionDiscount.percent,
                        })}
                      </span>
                      <span>-{formatUAH(promotionDiscountUAH)} грн.</span>
                    </FlexBox>
                  )}
                  {bonusDiscount > 0 && (
                    <FlexBox justifyContent="space-between">
                      <Trans i18nKey="checkout.bonus_discount" />
                      <span>-{bonusDiscount} грн.</span>
                    </FlexBox>
                  )}
                  <S.Total
                    style={{
                      marginTop: "20px",
                      justifyContent: "space-between",
                      display: "flex",
                    }}
                  >
                    <Trans i18nKey={"checkout.to_pay"} />
                    {/* &nbsp; */}
                    <span>
                      {cart?.total ? `${formatUAH(totalToPay)} грн.` : "🤪🤪🤪"}
                    </span>
                  </S.Total>
                  {currentWaitTime > 0 && (
                    <S.Total
                      style={{
                        marginTop: "20px",
                        justifyContent: "space-between",
                        display: "flex",
                      }}
                    >
                      <Trans i18nKey={"checkout.wait_time"} />
                      <span style={{ textAlign: "right" }}>
                        {`${formatMinutes(currentWaitTime)}`}
                      </span>
                    </S.Total>
                  )}
                </SkeletonWrap>
              </FlexBox>
            )}
          </div>
          {!!orderError && (
            <S.IssueBox $variant={"danger"} style={{ marginTop: 20 }}>
              {orderError}
            </S.IssueBox>
          )}
          {hasCartIssues ||
          (isCourierShipmentMethod &&
            cartTotal < selectedAddress?.min) ? null : (
            <div style={{ marginTop: "20px" }}>
              <SkeletonWrap
                loading={
                  loading || (isCourierShipmentMethod && isAddressLoading)
                }
                style={{ width: "100%" }}
              >
                <Button
                  loading={formik.isSubmitting}
                  disabled={formik.isSubmitting}
                  showSkeleton={
                    loading || (isCourierShipmentMethod && isAddressLoading)
                  }
                  type={"submit"}
                  style={{
                    width: "100%",
                  }}
                >
                  {t("checkout.order")}
                </Button>
              </SkeletonWrap>
            </div>
          )}
        </S.Form>
        <div style={{ display: "none" }} ref={wayforpayFormContainer}></div>
      </S.Container>
    );
  }
);
