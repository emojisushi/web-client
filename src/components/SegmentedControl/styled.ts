import styled from "styled-components";

const Wrapper = styled.div`
  position: relative;
  background: ${({ theme }) => theme.colors.canvas.inset2};
  box-shadow: ${({ theme }) => theme.shadows.canvasShadow};
  border-radius: ${({ theme }) => theme.borderRadius.smooth};
  /* grows when a label wraps onto a second line, e.g. on a narrow phone */
  min-height: 40px;
  width: 100%;
  display: flex;
  overflow: hidden;
`;

const Label = styled.label<{
  $selected: boolean;
  $compact: boolean;
}>`
  position: relative;
  /* room below for the selected marker when the label takes two lines */
  padding: ${({ $compact }) => ($compact ? "6px 4px 9px" : "6px 6px 9px")};
  margin: 2px;
  font-size: ${({ $compact }) => ($compact ? "13px" : "14px")};
  line-height: 1.2;
  text-align: center;
  /* sized by its text, so a longer label ("Забрати самостійно −10%") gets
     more room and stays on one line next to a short one */
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  justify-content: center;
  align-items: center;
  cursor: pointer;
  user-select: none;
  z-index: 2;
  :after {
    content: ${({ $selected }) => ($selected ? '""' : "none")};
    position: absolute;
    background-color: ${({ theme }) => theme.colors.brand};
    width: 15px;
    height: 2px;
    border-radius: 20px;
    top: calc(100% - 5px);
    left: 50%;
    transform: translateX(-50%);
  }
`;

const Input = styled.input<{
  length: number;
  index: number;
}>`
  display: none;
  &:checked + label {
    background: #292929;
  }
`;

// the label and its badge as one run of text: on a narrow screen the badge
// wraps together with the last word instead of standing in its own column
const Text = styled.span`
  text-wrap: balance;
`;

// a short accent next to the label, e.g. "−10%" on a tab with a discount
const Badge = styled.span`
  margin-left: 5px;
  color: ${({ theme }) => theme.colors.brand};
  font-weight: 600;
  white-space: nowrap;
`;

export { Wrapper, Label, Input, Text, Badge };
